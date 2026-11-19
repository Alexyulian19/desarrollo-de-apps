import axios from 'axios'

export function getErrorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    if (!err.response) return 'No hay conexión con el servidor. Revisa la IP y la red del backend.'
    const data: any = err.response.data
    if (data?.errors) return Object.values(data.errors).flat().join(' ')
    if (data?.message) return data.message
  }
  return 'Ocurrió un error inesperado.'
}

export const formatCOP = (v: number) =>
  new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(v)
