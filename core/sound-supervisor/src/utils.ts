import * as os from 'os'

export function getIPAddresses(): string[] {
  const networkInterfaces = os.networkInterfaces()
  return Object.keys(networkInterfaces)
    .filter(i => i.includes('wlan') || i.includes('eth'))
    .flatMap(i => networkInterfaces[i] ?? [])
    .filter(i => !i.internal && i.family === 'IPv4')
    .map(i => i.address)
}

export function getIPAddress(): string | null {
  return getIPAddresses()[0] ?? null
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// --- balena supervisor API ---
// Env vars are injected by io.balena.features.supervisor-api
function supervisorUrl(path: string): string {
  return `${process.env.BALENA_SUPERVISOR_ADDRESS}${path}?apikey=${process.env.BALENA_SUPERVISOR_API_KEY}`
}

async function supervisorPost(path: string, body?: object): Promise<string> {
  const response = await fetch(supervisorUrl(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {})
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`Supervisor ${path} failed with ${response.status}: ${text}`)
  }
  return text
}

// Start/stop/restart a service of this app. Services that are not part of the
// release (e.g. airplay or multiroom in the slim stack) only produce a log line;
// errors are never thrown so callers can fire and forget.
async function executeBalenaServiceAction(service: string, action: string): Promise<void> {
  try {
    await supervisorPost(`/v2/applications/${process.env.BALENA_APP_ID}/${action}-service`, { serviceName: service })
  } catch (error) {
    console.log(`Could not ${action} service '${service}': ${errorMessage(error)}`)
  }
}

export function restartBalenaService(service: string): Promise<void> {
  return executeBalenaServiceAction(service, 'restart')
}

export function startBalenaService(service: string): Promise<void> {
  return executeBalenaServiceAction(service, 'start')
}

export function stopBalenaService(service: string): Promise<void> {
  return executeBalenaServiceAction(service, 'stop')
}

export function rebootDevice(): Promise<string> {
  return supervisorPost('/v1/reboot')
}

export function shutdownDevice(): Promise<string> {
  return supervisorPost('/v1/shutdown')
}

export function restartDevice(): Promise<string> {
  return supervisorPost('/v1/restart', { appId: process.env.BALENA_APP_ID })
}
