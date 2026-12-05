/** 記住目前選定班級的 cookie（ADR 0036）：不含祕密，只是偏好；站內路徑全站有效、保留一年。 */
export function clsCookieOptions(baseUrl: string) {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: baseUrl.startsWith('https://'),
    maxAge: 365 * 24 * 60 * 60,
  };
}
