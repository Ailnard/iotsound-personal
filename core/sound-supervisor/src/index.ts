import * as cote from 'cote'
import BalenaAudio from 'balena-audio'
import SoundAPI from './SoundAPI'
import SoundConfig from './SoundConfig'
import { constants } from './constants'
import { errorMessage } from './utils'

// Since Node 15 an unhandled promise rejection terminates the process. Some
// rejections come from inside balena-audio (e.g. "PARequest timed out" while the
// audio block restarts), so log them instead of crashing the sound supervisor.
process.on('unhandledRejection', (reason) => {
  console.log(`Unhandled promise rejection: ${errorMessage(reason)}`)
})

// balenaSound core
const config: SoundConfig = new SoundConfig()
const audioBlock: BalenaAudio = new BalenaAudio(`tcp:${config.device.ip}:4317`)
const soundAPI: SoundAPI = new SoundAPI(config, audioBlock)
config.bindAudioBlock(audioBlock)

// Fleet communication
const discoveryOptions: any = {
  log: false,
  helloLogsEnabled: false,
  statusLogsEnabled: false
}
const fleetPublisher: cote.Publisher = new cote.Publisher({ name: 'balenaSound publisher' }, discoveryOptions)
const fleetSubscriber: cote.Subscriber = new cote.Subscriber({ name: 'balenaSound subscriber' }, discoveryOptions)

init().catch(error => {
  console.log(`Sound supervisor failed to start: ${errorMessage(error)}`)
  process.exit(1)
})

async function init() {
  // The HTTP API must come up first: the audio block waits for /ping before starting PulseAudio
  await soundAPI.listen(constants.port)
  await connectAudioBlock()

  // For multi room, allow cote to establish connections before sending fleet-sync
  if (config.isMultiRoomEnabled()) {
    await timeout(constants.coteDelay)
    console.log('Joining the fleet, requesting master info with fleet-sync...')
    fleetPublisher.publish('fleet-sync', { type: 'sync', origin: config.device.ip })
  }

  // Periodically sync the fleet
  setInterval(() => {
    if (config.isMultiRoomEnabled()) {
      fleetPublisher.publish('fleet-sync', { type: 'sync', origin: config.device.ip })
    }
  }, constants.multiroom.pollInterval)
}

// balena-audio retries the TCP connection itself, but setup steps after it
// (client name, subscribe, volume) can still time out while PulseAudio starts.
async function connectAudioBlock() {
  for (let attempt = 1; ; attempt++) {
    try {
      await audioBlock.listen()
      await audioBlock.setVolume(constants.volume)
      return
    } catch (error) {
      console.log(`Audio block setup failed (attempt ${attempt}): ${errorMessage(error)}. Retrying in 5s...`)
      audioBlock.removeAllListeners('sink')
      try { audioBlock.disconnect() } catch { /* not connected */ }
      await timeout(5000)
    }
  }
}

// Event: "play"
// Source: audio block
// On audio playback, set this server as the multiroom-master
// We check the input sink that receives all audio sources
audioBlock.on('play', (sink: any) => {
  if (constants.debug) {
    console.log(`[event] Audio block: play`)
    console.log(sink)
  }

  if (config.isMultiRoomServer() && sink.name === constants.inputSink) {
    console.log(`Playback started, announcing ${config.device.ip} as multi-room master!`)
    fleetPublisher.publish('fleet-update', { type: 'master', master: config.device.ip })
  }
})

// Event: "fleet-update"
// Source: fleet
// If the master server changed, reset multiroom-client service
fleetSubscriber.on('fleet-update', (data: any) => {
  if (constants.debug) {
    console.log(`[event] fleet: fleet-update`)
    console.log(data)
  }

  if (config.isNewMultiRoomMaster(data.master) && !config.multiroom.forced && !constants.multiroom.disallowUpdates) {
    console.log(`Multi-room master has changed to ${data.master}, restarting snapcast-client...`)
    config.setMultiRoomMaster(data.master)
  }
})

// Event: "fleet-sync"
// Source: fleet
// When it receives this event the multiroom master announces itself as the master
// This happens when a new device joines the fleet but also periodically
fleetSubscriber.on('fleet-sync', (data: any) => {
  if (constants.debug) {
    console.log(`[event] fleet: fleet-sync`)
    console.log(data)
  }

  if (config.isMultiRoomMaster() && data.origin !== config.device.ip) {
    fleetPublisher.publish('fleet-update', { type: 'master', master: config.multiroom.master })
  }
})

async function timeout(delay: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, delay))
}
