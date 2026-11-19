export interface Point { name: string; latitude: number; longitude: number }

export function distanceKm(a: Point, b: Point) {
  const toRad = (v: number) => (v * Math.PI) / 180
  const dLat = toRad(b.latitude - a.latitude)
  const dLng = toRad(b.longitude - a.longitude)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

export function routeKm(route: [number, number][]) {
  let total = 0
  for (let i = 1; i < route.length; i++) {
    total += distanceKm({ name: '', latitude: route[i - 1][0], longitude: route[i - 1][1] }, { name: '', latitude: route[i][0], longitude: route[i][1] })
  }
  return total
}

const OSRM_SERVERS = [
  '/osrm/routed-car',
  'https://routing.openstreetmap.de/routed-car',
  'https://router.project-osrm.org',
]

export async function fetchRoute(from: Point, to: Point): Promise<[number, number][]> {
  for (const base of OSRM_SERVERS) {
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 5000)
      const url = `${base}/route/v1/driving/${from.longitude},${from.latitude};${to.longitude},${to.latitude}?overview=full&geometries=geojson`
      const res = await fetch(url, { signal: ctrl.signal })
      clearTimeout(timer)
      const data = await res.json()
      const coords: [number, number][] | undefined = data?.routes?.[0]?.geometry?.coordinates?.map(([lng, lat]: [number, number]) => [lat, lng] as [number, number])
      if (coords && coords.length > 1) return coords
    } catch { /* intenta el siguiente */ }
  }
  const steps = 40
  return Array.from({ length: steps + 1 }, (_, i) => [from.latitude + ((to.latitude - from.latitude) * i) / steps, from.longitude + ((to.longitude - from.longitude) * i) / steps] as [number, number])
}
