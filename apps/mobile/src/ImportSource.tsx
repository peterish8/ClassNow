import { useEffect, useState } from 'react';
import { Image, Pressable, View } from 'react-native';
import type { Quad } from './timetable/types';
import { Glass, T, rgba, usePalette } from './ui';

type Props = {
  uri: string;
  source?: { width: number; height: number };
  highlight: Quad;
  compact?: boolean;
};

export function ImportSource({ uri, source, highlight, compact = false }: Props) {
  const palette = usePalette();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [width, setWidth] = useState(0);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (source) return;
    let active = true;
    void Image.getSize(uri).then(result => { if (active) setSize(result); }).catch(() => {});
    return () => { active = false; };
  }, [source, uri]);

  const image = source ?? size;
  const aspect = image.width > 0 && image.height > 0 ? image.width / image.height : 1.8;
  const height = compact ? 145 : 190;
  const left = highlight.length ? Math.min(...highlight.map(point => point[0])) : 0;
  const right = highlight.length ? Math.max(...highlight.map(point => point[0])) : 1;
  const top = highlight.length ? Math.min(...highlight.map(point => point[1])) : 0;
  const bottom = highlight.length ? Math.max(...highlight.map(point => point[1])) : 1;
  const fit = Math.min(width, height * aspect);
  const scale = zoomed ? Math.min(5, Math.max(2, 0.85 / Math.max(right - left, bottom - top))) : 1;
  const imageWidth = fit * scale;
  const imageHeight = imageWidth / aspect;
  const offsetX = zoomed ? width / 2 - imageWidth * (left + right) / 2 : (width - imageWidth) / 2;
  const offsetY = zoomed ? height / 2 - imageHeight * (top + bottom) / 2 : (height - imageHeight) / 2;

  return (
    <Glass style={{ padding: 6, marginBottom: 12 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={zoomed ? 'Show whole source image' : 'Zoom into source image'}
        onPress={() => setZoomed(value => !value)}
      >
        <View onLayout={event => setWidth(event.nativeEvent.layout.width)} style={{ height, overflow: 'hidden', borderRadius: 16, backgroundColor: '#000' }}>
          <Image source={{ uri }} resizeMode="stretch" style={{ position: 'absolute', width: imageWidth, height: imageHeight, left: offsetX, top: offsetY }} />
          {!!highlight.length && <View pointerEvents="none" style={{
            position: 'absolute',
            borderColor: palette.accent,
            backgroundColor: rgba(palette.accent, 0.12),
            borderWidth: 2,
            borderRadius: 4,
            left: offsetX + imageWidth * left,
            top: offsetY + imageHeight * top,
            width: imageWidth * (right - left),
            height: imageHeight * (bottom - top),
          }} />}
        </View>
        <T size={13} bold color={palette.accent} style={{ textAlign: 'center', paddingTop: 10, paddingBottom: 8 }}>
          {zoomed ? 'Show whole image' : highlight.length ? 'Zoom into highlighted cell' : 'Zoom into image'}
        </T>
      </Pressable>
    </Glass>
  );
}
