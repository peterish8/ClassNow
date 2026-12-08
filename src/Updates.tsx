import { useState } from 'react';
import { Alert, Linking } from 'react-native';
import app from '../app.json';
import { Button, Glass, T, usePalette } from './ui';

const repository = 'peterish8/ClassNow';
const apkName = 'ClassNow.apk';
const installed = app.expo.version;
const releaseEndpoint = `https://api.github.com/repos/${repository}/releases/latest`;

type Release = { version: string; url: string };
type UpdateState =
  | { kind: 'idle' | 'checking' | 'current' | 'error' }
  | { kind: 'available'; release: Release };

function versionParts(version: string) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return match?.slice(1).map(Number);
}

function newer(version: string, current: string) {
  const next = versionParts(version);
  const previous = versionParts(current);
  if (!next || !previous) return false;
  const different = next.findIndex((part, index) => part !== previous[index]);
  return different >= 0 && next[different] > previous[different];
}

export function Updates() {
  const palette = usePalette();
  const [state, setState] = useState<UpdateState>({ kind: 'idle' });

  const check = async () => {
    setState({ kind: 'checking' });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(releaseEndpoint, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: controller.signal,
      });
      if (!response.ok) throw Error('The release server could not be reached.');
      const release = await response.json() as { tag_name?: string; assets?: { name: string; browser_download_url: string }[] };
      const tag = release.tag_name;
      if (!tag || !versionParts(tag)) throw Error('The release has an invalid version.');
      if (!newer(tag, installed)) {
        setState({ kind: 'current' });
        return;
      }
      const url = `https://github.com/${repository}/releases/download/${tag}/${apkName}`;
      if (!release.assets?.some(asset => asset.name === apkName && asset.browser_download_url === url)) {
        throw Error('The release APK is unavailable.');
      }
      setState({ kind: 'available', release: { version: tag.replace(/^v/, ''), url } });
    } catch {
      setState({ kind: 'error' });
    } finally {
      clearTimeout(timeout);
    }
  };

  const download = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('Could not open the download', 'Check that a browser is installed, then try again.');
    }
  };

  return (
    <>
      <T display size={19} style={{ marginTop: 23, marginBottom: 9 }}>Updates</T>
      <Glass style={{ padding: 15, gap: 9 }}>
        <T bold>Installed version {installed}</T>
        {state.kind === 'current' && <T size={12} color={palette.green}>You have the latest version.</T>}
        {state.kind === 'error' && <T size={12} color={palette.notice}>Couldn’t check for updates. Check your connection and try again.</T>}
        {state.kind === 'available' ? (
          <>
            <T size={12} color={palette.muted}>Version {state.release.version} is available. Open the downloaded file to install it.</T>
            <Button label="Download update" icon="download" onPress={() => void download(state.release.url)} />
          </>
        ) : (
          <Button secondary label={state.kind === 'checking' ? 'Checking…' : 'Check for updates'} icon="refresh-cw" disabled={state.kind === 'checking'} onPress={() => void check()} />
        )}
      </Glass>
    </>
  );
}
