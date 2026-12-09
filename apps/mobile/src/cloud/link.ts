import { engine } from '../native';
import { monday } from '../timetable/calendar';
import { cloudConfig } from './client';
import { cloudToDraft, parseCloudResponse, type CloudDraft } from './mapping';

/** The website that sends timetables to this phone. */
export const WEBSITE_URL = 'https://classnow-web.vercel.app';

/** Worker base URL, derived from the configured /extract endpoint. */
function base(): { url: string; token: string } | null {
  const config = cloudConfig();
  return config ? { url: config.url.replace(/\/extract\/?$/, ''), token: config.token } : null;
}

export const linkAvailable = (): boolean => base() !== null;

/** This phone's code, shown as XXXX-XXXX-XXXX. */
export function linkCode(): string {
  try {
    return engine().linkCode();
  } catch {
    return '';
  }
}

export const formatCode = (code: string) => code.replace(/(.{4})(?=.)/g, '$1-');

let registered: string | null = null;

/** Tells the Worker this code belongs to a ClassNow phone. Safe to repeat. */
export async function registerLink(code = linkCode()): Promise<void> {
  const config = base();
  if (!config || !code || registered === code) return;
  const response = await fetch(`${config.url}/link`, {
    method: 'POST',
    headers: { 'x-classnow-token': config.token, 'x-link-code': code },
  });
  if (!response.ok) throw new Error(`Linking failed (${response.status}).`);
  registered = code;
}

/** Makes a new code; browsers linked with the old one stop working. */
export async function resetLink(): Promise<string> {
  const code = await engine().resetLinkCode();
  await registerLink(code).catch(() => {});
  return code;
}

/** A timetable sent from the website, if one is waiting. Collecting it clears it. */
export async function collectFromWebsite(): Promise<CloudDraft | null> {
  const config = base();
  const code = linkCode();
  if (!config || !code) return null;
  await registerLink(code).catch(() => {});
  const response = await fetch(`${config.url}/inbox`, {
    method: 'POST',
    headers: { 'x-classnow-token': config.token, 'x-link-code': code },
  });
  if (!response.ok) return null;
  const body = (await response.json().catch(() => null)) as { item?: unknown } | null;
  const parsed = body?.item ? parseCloudResponse(body.item) : null;
  return parsed ? cloudToDraft(parsed, monday()) : null;
}
