// Minimal balenaCloud API client, replaces the large balena-sdk dependency.
// Env vars are injected by io.balena.features.balena-api: BALENA_API_KEY (device API key)
// and BALENA_API_URL. BALENA_DEVICE_UUID is always present in balenaOS.

const API_VERSION = 'v7'

function apiUrl(path: string): string {
  const base = (process.env.BALENA_API_URL ?? 'https://api.balena-cloud.com').replace(/\/+$/, '')
  return `${base}/${API_VERSION}/${path}`
}

async function request(method: string, path: string, body?: object): Promise<any> {
  const response = await fetch(apiUrl(path), {
    method,
    headers: {
      'Authorization': `Bearer ${process.env.BALENA_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`balenaCloud API ${method} ${path} failed with ${response.status}: ${text}`)
  }
  return text ? JSON.parse(text) : null
}

function quote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

async function getDeviceId(uuid: string): Promise<number> {
  const result = await request('GET', `device?$select=id&$filter=uuid eq ${quote(uuid)}`)
  const device = result?.d?.[0]
  if (!device) {
    throw new Error(`Device ${uuid} not found`)
  }
  return device.id
}

// Create or update a device configuration variable (e.g. BALENA_HOST_CONFIG_dtoverlay)
export async function setDeviceConfigVar(uuid: string, name: string, value: string): Promise<void> {
  const deviceId = await getDeviceId(uuid)
  const existing = await request('GET', `device_config_variable?$select=id&$filter=device eq ${deviceId} and name eq ${quote(name)}`)
  const variable = existing?.d?.[0]
  if (variable) {
    await request('PATCH', `device_config_variable(${variable.id})`, { value })
  } else {
    await request('POST', 'device_config_variable', { device: deviceId, name, value })
  }
}
