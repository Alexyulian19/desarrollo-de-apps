import type { Point } from '../components/MapView'

// Distancia en línea recta entre dos puntos (fórmula de Haversine), en km
export function distanceKm(a: Point, b: Point) {
  const toRad = (v: number) => (v * Math.PI) / 180
  const dLat = toRad(b.latitude - a.latitude)
  const dLng = toRad(b.longitude - a.longitude)
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

// Longitud total de un recorrido, en km
export function routeKm(route: [number, number][]) {
  let total = 0
  for (let i = 1; i < route.length; i++) {
    total += distanceKm(
      { name: '', latitude: route[i - 1][0], longitude: route[i - 1][1] },
      { name: '', latitude: route[i][0], longitude: route[i][1] }
    )
  }
  return total
}

// Pide a OSRM (servicio gratuito de rutas de OpenStreetMap) el recorrido por las calles.
// Si falla, devuelve una línea recta dividida en tramos.
export async function fetchRoute(from: Point, to: Point): Promise<[number, number][]> {
  try {
    const url =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${from.longitude},${from.latitude};${to.longitude},${to.latitude}?overview=full&geometries=geojson`
    const res = await fetch(url)
    const data = await res.json()
    const coords: [number, number][] = data.routes[0].geometry.coordinates.map(
      ([lng, lat]: [number, number]) => [lat, lng] as [number, number]
    )
    if (coords.length > 1) return coords
  } catch {
    /* sin conexión con OSRM: se usa la línea recta */
  }
  const steps = 40
  return Array.from({ length: steps + 1 }, (_, i) => [
    from.latitude + ((to.latitude - from.latitude) * i) / steps,
    from.longitude + ((to.longitude - from.longitude) * i) / steps,
  ])
}
