import * as path from 'path'
import * as fs from 'fs'
import express, { Application, NextFunction, Request, Response } from 'express'
import SoundConfig from './SoundConfig'
import BalenaAudio from 'balena-audio'
import { constants } from './constants'
import { restartDevice, rebootDevice, shutdownDevice, errorMessage } from './utils'
import { setDeviceConfigVar } from './BalenaCloud'

// Release version is read from balena.yml, which the Dockerfile copies next to the app
function readVersion(): string {
  try {
    const balenaYml = fs.readFileSync(path.join(__dirname, '..', 'balena.yml'), 'utf8')
    return balenaYml.match(/^version:\s*['"]?([^'"\s]+)/m)?.[1] ?? 'unknown'
  } catch {
    return 'unknown'
  }
}
const VERSION = readVersion()

export default class SoundAPI {
  private api: Application

  constructor(public config: SoundConfig, public audioBlock: BalenaAudio) {
    this.api = express()
    this.api.use(express.json())

    // Healthcheck endpoint
    this.api.get('/ping', (_req, res) => { res.send('OK') })

    // Configuration
    this.api.get('/config', (_req, res) => { res.json(this.config) })

    // Config variables -- one by one
    for (const [key, value] of Object.entries(this.config)) {
      this.api.get(`/${key}`, (_req, res) => sendValue(res, this.config[key]))
      if (value && typeof value === 'object') {
        for (const subKey of Object.keys(value)) {
          this.api.get(`/${key}/${subKey}`, (_req, res) => sendValue(res, this.config[key][subKey]))
        }
      }
    }

    // balenaSound version
    this.api.get('/version', (_req, res) => { res.send(VERSION) })

    // Config variables -- update mode
    this.api.post('/mode', (req, res) => {
      const updated: boolean = this.config.setMode(req.body?.mode)
      res.json({ mode: this.config.mode, updated })
    })

    // Audio block (Express 5 forwards rejected promises to the error handler)
    this.api.get('/audio', async (_req, res) => { res.json(await this.audioBlock.getInfo()) })
    this.api.get('/audio/volume', async (_req, res) => { res.json(await this.audioBlock.getVolume()) })
    this.api.post('/audio/volume', async (req, res) => { res.json(await this.audioBlock.setVolume(req.body?.volume)) })
    this.api.get('/audio/sinks', async (_req, res) => { res.json(stringify(await this.audioBlock.getSinkList())) })

    // Device management
    this.api.post('/device/restart', async (_req, res) => { res.json(await restartDevice()) })
    this.api.post('/device/reboot', async (_req, res) => { res.json(await rebootDevice()) })
    this.api.post('/device/shutdown', async (_req, res) => { res.json(await shutdownDevice()) })
    this.api.post('/device/dtoverlay', async (req, res) => {
      const dtoverlay = req.body?.dtoverlay
      try {
        console.log(`Applying BALENA_HOST_CONFIG_dtoverlay=${dtoverlay}...`)
        await setDeviceConfigVar(process.env.BALENA_DEVICE_UUID!, 'BALENA_HOST_CONFIG_dtoverlay', String(dtoverlay))
        res.json({ status: 'OK' })
      } catch (error) {
        console.log(errorMessage(error))
        res.json({ error: errorMessage(error) })
      }
    })

    // Support endpoint -- Gathers information for troubleshooting
    this.api.get('/support', async (_req, res) => {
      res.json({
        version: VERSION,
        config: this.config,
        audio: await this.audioBlock.getInfo(),
        sinks: stringify(await this.audioBlock.getSinkList()),
        volume: await this.audioBlock.getVolume(),
        constants: constants
      })
    })

    // Local UI
    this.api.use('/', express.static(path.join(__dirname, 'ui')))

    // Error catchall
    this.api.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
      res.status(500).json({ error: err.message })
    })
  }

  public async listen(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = this.api.listen(port, () => {
        console.log(`Sound supervisor listening on port ${port}`)
        resolve()
      })
      server.on('error', reject)
    })
  }

}

// Strings are sent as plain text (the audio block reads /mode with curl), everything else as JSON
function sendValue(res: Response, value: unknown): void {
  if (typeof value === 'string') {
    res.send(value)
  } else {
    res.json(value ?? null)
  }
}

// Required to avoid: "TypeError: Do not know how to serialize a BigInt"
function stringify(value: unknown) {
  return JSON.parse(JSON.stringify(value, (_, v) => typeof v === 'bigint' ? `${v}n` : v))
}
