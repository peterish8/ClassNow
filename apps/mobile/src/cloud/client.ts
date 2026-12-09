import appConfig from '../../app.json';
import { engine } from '../native';
import { monday } from '../timetable/calendar';
import { cloudToDraft, parseCloudResponse, type CloudDraft } from './mapping';

/** Long side of the photo sent to the cloud reader, and its JPEG quality. */
const UPLOAD_MAX_SIDE = 1600;
const UPLOAD_QUALITY = 80;
/** The worker tries up to four models at 25 s each, so allow for a slow chain. */
const REQUEST_TIMEOUT_MS = 100_000;

const FLAG_ENABLED = 'cloud_enabled';
const FLAG_HINT = 'cloud_hint_shown';

type CloudConfig = { url: string; token: string };

/**
 * The worker URL and shared token come from `app.json` -> `expo.extra`
 * (`cloudExtractUrl`, `cloudAppToken`) or the EXPO_PUBLIC_CLOUD_EXTRACT_URL /
 * EXPO_PUBLIC_CLOUD_APP_TOKEN environment variables at build time. Without both,
 * cloud reading simply does not exist in this build.
 */
export function cloudConfig(): CloudConfig | null {
  const extra = (appConfig as { expo?: { extra?: { cloudExtractUrl?: string; cloudAppToken?: string } } }).expo?.extra;
  const url = (process.env.EXPO_PUBLIC_CLOUD_EXTRACT_URL || extra?.cloudExtractUrl || '').trim();
  const token = (process.env.EXPO_PUBLIC_CLOUD_APP_TOKEN || extra?.cloudAppToken || '').trim();
  if (!/^https:\/\//i.test(url) || !token) return null;
  return { url, token };
}

export const cloudConfigured = (): boolean => cloudConfig() !== null;

function readFlag(key: string): boolean {
  try {
    return !!engine().getFlag(key);
  } catch {
    return false;
  }
}

/** The persisted opt-in. Off unless the user switched it on. */
export const cloudEnabled = (): boolean => readFlag(FLAG_ENABLED);
export const setCloudEnabled = (value: boolean): Promise<void> => engine().setFlag(FLAG_ENABLED, value);
export const cloudHintShown = (): boolean => readFlag(FLAG_HINT);
export const markCloudHintShown = (): Promise<void> => engine().setFlag(FLAG_HINT, true).catch(() => {});

/**
 * Sends a downsized copy of the photo to the user's own worker and maps the answer into
 * a reviewable week. Only call this when the user has opted in.
 */
export async function extractWithCloud(imageUri: string, fallbackMonday: string = monday()): Promise<CloudDraft> {
  const config = cloudConfig();
  if (!config) throw new Error('Cloud reading is not set up in this build.');
  const imageBase64 = await engine().encodeForUpload(imageUri, UPLOAD_MAX_SIDE, UPLOAD_QUALITY);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(config.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-classnow-token': config.token },
      body: JSON.stringify({ imageBase64, mimeType: 'image/jpeg', fallbackMonday }),
      signal: controller.signal,
    });
  } catch (error) {
    throw new Error(controller.signal.aborted ? 'The cloud reader took too long.' : 'The cloud reader could not be reached.');
  } finally {
    clearTimeout(timer);
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Handled below.
  }
  if (!response.ok) {
    const code = (body as { error?: string } | null)?.error;
    throw new Error(code === 'rate_limited' ? 'The cloud reader is busy; try again later.' : `The cloud reader returned an error (${code ?? response.status}).`);
  }
  const parsed = parseCloudResponse(body);
  if (!parsed) throw new Error('The cloud reader sent an answer ClassNow could not understand.');
  return cloudToDraft(parsed, fallbackMonday);
}
