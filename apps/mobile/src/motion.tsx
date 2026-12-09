/*
 * ClassNow's launch and timetable import animations.
 * - Intro: the launch moment. A glass icon tile blooms blue light that settles in a corner.
 * - Processing: while a timetable is read, the screen dims and blue light rises and churns
 *   at the bottom; when the work lands it sweeps to the top and the label becomes a tick.
 */
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Image, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { T, usePalette, useReducedMotion } from './ui';

const out = Easing.out(Easing.cubic);
const inOut = Easing.inOut(Easing.cubic);
const at = (v: Animated.Value, toValue: number, duration: number, delay = 0, easing = out) =>
  Animated.timing(v, { toValue, duration, delay, easing, useNativeDriver: true });

/** The app icon (a frosted pocket of timetable cards), with a glint on its top-right rim. */
function IconTile({ size = 96, glint }: { size?: number; glint: Animated.Value }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.24, boxShadow: '0 0 26px 2px rgba(70,190,255,0.55), 0 0 60px 6px rgba(40,120,255,0.35)' }}>
      <Image source={require('../assets/icon-tile-dark.png')} style={{ width: size, height: size }} />
      <Animated.View pointerEvents="none" style={{
        position: 'absolute', top: -size * 0.1, right: -size * 0.1, width: size * 0.42, height: size * 0.42, opacity: glint,
        experimental_backgroundImage: 'radial-gradient(circle at 50% 50%, rgba(255,255,255,0.95) 0%, rgba(140,190,255,0.4) 30%, rgba(140,190,255,0) 65%)',
      }} />
    </View>
  );
}

/** A headline that resolves word by word, left to right, each word easing up from a soft start. */
function Words({ text, base, reduced, size = 28 }: { text: string; base: number; reduced: boolean; size?: number }) {
  const words = text.split(' ');
  const vals = useRef(words.map(() => new Animated.Value(0))).current;
  useEffect(() => {
    vals.forEach(value => value.setValue(reduced ? 1 : 0));
    if (reduced) return;
    const anim = Animated.parallel(vals.map((v, i) => at(v, 1, 380, base + i * 70)));
    anim.start();
    return () => anim.stop();
  }, [vals, base, reduced]);
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'center' }}>
      {words.map((w, i) => (
        <Animated.View key={i} style={{ opacity: vals[i], transform: [
          { translateY: vals[i].interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) },
          { scale: vals[i].interpolate({ inputRange: [0, 1], outputRange: [1.06, 1] }) },
        ] }}>
          <T display size={size} style={{ textAlign: 'center', letterSpacing: -0.4 }}>{w}{i < words.length - 1 ? ' ' : ''}</T>
        </Animated.View>
      ))}
    </View>
  );
}

export function Intro({ onDone }: { onDone: () => void }) {
  const reduced = useReducedMotion();
  const [skipping, setSkipping] = useState(false);
  const icon = useRef(new Animated.Value(0)).current;
  const sub = useRef(new Animated.Value(0)).current;
  const halo = useRef(new Animated.Value(0)).current;
  const haloOut = useRef(new Animated.Value(1)).current;
  const wash = useRef(new Animated.Value(0)).current;
  const breathe = useRef(new Animated.Value(1)).current;
  const drift = useRef(new Animated.Value(0)).current;
  const glint = useRef(new Animated.Value(0)).current;
  const exit = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const finish: Animated.EndCallback = ({ finished }) => { if (finished) onDone(); };
    if (skipping) {
      const skip = at(fade, 0, reduced ? 0 : 200);
      skip.start(finish);
      return () => skip.stop();
    }
    [icon, sub, halo, wash, drift, glint, exit].forEach(value => value.setValue(0));
    [fade, haloOut, breathe].forEach(value => value.setValue(1));
    if (reduced) {
      [icon, sub, wash, glint].forEach(v => v.setValue(1));
      const hold = at(fade, 0, 250, 900);
      hold.start(finish);
      return () => hold.stop();
    }
    const loop = Animated.loop(Animated.sequence([
      at(breathe, 0.8, 800, 0, inOut),
      at(breathe, 1, 800, 0, inOut),
    ]));
    const show = Animated.parallel([
      at(icon, 1, 400),
      at(sub, 1, 300, 500, Easing.out(Easing.quad)),
      at(halo, 1, 600, 400),
      at(haloOut, 0, 400, 1000, inOut),
      at(wash, 1, 500, 900, inOut),
      at(drift, 1, 400, 1000, inOut),
      at(glint, 1, 400, 1000),
    ]);
    show.start();
    const loopTimer = setTimeout(() => loop.start(), 1400);
    const leave = Animated.parallel([
      at(exit, 1, 350, 3400, Easing.in(Easing.cubic)),
      at(fade, 0, 350, 3500, Easing.out(Easing.quad)),
    ]);
    leave.start(finish);
    return () => { show.stop(); leave.stop(); loop.stop(); clearTimeout(loopTimer); };
  }, [skipping, reduced, onDone, icon, sub, halo, haloOut, wash, breathe, drift, glint, exit, fade]);

  return (
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: fade, zIndex: 50 }]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={() => setSkipping(true)} accessibilityRole="button" accessibilityLabel="Skip intro">
        {/* the blue wash, and the light that settles in the lower-right corner */}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: wash,
          experimental_backgroundImage: 'linear-gradient(180deg, rgba(4,10,24,1) 0%, rgba(6,22,48,1) 55%, rgba(8,46,92,1) 100%)' }]} />
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: Animated.multiply(wash, breathe),
          experimental_backgroundImage: 'radial-gradient(circle at 100% 72%, rgba(60,190,255,0.75) 0%, rgba(40,120,255,0.25) 30%, rgba(40,120,255,0) 60%)' }]} />
        <Animated.View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32,
          opacity: exit.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
          transform: [
            { translateY: drift.interpolate({ inputRange: [0, 1], outputRange: [0, 10] }) },
            { scale: exit.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] }) },
          ] }}>
          <View style={{ alignItems: 'center', justifyContent: 'center', marginBottom: 64 }}>
            {/* the bloom behind the icon */}
            <Animated.View pointerEvents="none" style={{ position: 'absolute', width: 250, height: 250,
              opacity: Animated.multiply(halo, haloOut),
              transform: [{ scale: halo.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.7] }) }],
              experimental_backgroundImage: 'radial-gradient(circle at 50% 50%, rgba(150,235,255,1) 0%, rgba(70,200,255,0.75) 22%, rgba(40,130,255,0.35) 42%, rgba(40,130,255,0) 64%)' }} />
            <Animated.View style={{ opacity: icon, transform: [{ scale: icon.interpolate({ inputRange: [0, 1], outputRange: [0.82, 1] }) }] }}>
              <IconTile glint={glint} />
            </Animated.View>
          </View>
          <Words text="The class you’re in," base={100} reduced={reduced} />
          <Words text="one glance away" base={260} reduced={reduced} />
          <Animated.View style={{ opacity: sub, marginTop: 10 }}><T size={13} color="rgba(220,232,255,0.7)" style={{ textAlign: 'center' }}>ClassNow · on your lock screen</T></Animated.View>
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

/** One soft blob of light that drifts side to side and breathes. */
function Blob({ color, x, period, size, phase, height, reduced }: { color: string; x: `${number}%`; period: number; size: number; phase: number; height: number; reduced: boolean }) {
  const t = useRef(new Animated.Value(phase)).current;
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(t, { toValue: 1, duration: period * (1 - phase), easing: inOut, useNativeDriver: true }),
      Animated.timing(t, { toValue: 0, duration: period, easing: inOut, useNativeDriver: true }),
      Animated.timing(t, { toValue: phase, duration: period * phase, easing: inOut, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [t, period, phase, reduced]);
  return (
    <Animated.View pointerEvents="none" style={{
      position: 'absolute', bottom: -size * 0.35, left: x, marginLeft: -size / 2, width: size, height: size,
      transform: [
        { translateX: t.interpolate({ inputRange: [0, 1], outputRange: [-0.22 * size, 0.22 * size] }) },
        { translateY: t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, -0.06 * height, 0] }) },
        { scale: t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.9, 1.1, 0.9] }) },
      ],
      experimental_backgroundImage: `radial-gradient(circle at 50% 50%, ${color} 0%, rgba(0,0,0,0) 62%)`,
    }} />
  );
}

/**
 * Shown while `active`. When `active` turns false with a `done` label, the light sweeps up,
 * the label turns into a tick, and the overlay leaves; without one it just fades out.
 */
export function Processing({ active, label, detail, done }: { active: boolean; label: string; detail?: string; done?: string | null }) {
  const C = usePalette();
  const reduced = useReducedMotion();
  const { height, width } = useWindowDimensions();
  const [shown, setShown] = useState(active);
  const [finished, setFinished] = useState<string | null>(null);
  const scrim = useRef(new Animated.Value(0)).current;
  const text = useRef(new Animated.Value(0)).current;
  const glow = useRef(new Animated.Value(0)).current;
  const sweep = useRef(new Animated.Value(0)).current;
  const lastLabel = useRef(label);
  if (active) lastLabel.current = label;

  useEffect(() => {
    if (active) {
      setShown(true);
      setFinished(null);
      [scrim, text, glow, sweep].forEach(v => v.setValue(0));
      const enter = Animated.parallel([
        at(scrim, 1, reduced ? 0 : 350, 0, Easing.out(Easing.quad)),
        at(text, 1, reduced ? 0 : 200, reduced ? 0 : 250),
        at(glow, 1, reduced ? 0 : 600, reduced ? 0 : 300),
      ]);
      enter.start();
      return () => enter.stop();
    }
    if (!shown) return;
    setFinished(done ?? null);
    const leave = done
      ? Animated.sequence([
        Animated.parallel([
          at(scrim, 1, reduced ? 0 : 150),
          at(text, 1, reduced ? 0 : 150),
          at(sweep, 1, reduced ? 0 : 180),
          Animated.sequence([Animated.delay(reduced ? 0 : 180), at(glow, 0, reduced ? 0 : 500, 0, Easing.out(Easing.quad))]),
        ]),
        Animated.delay(reduced ? 300 : 200),
        at(scrim, 0, 250, 0, Easing.out(Easing.quad)),
      ])
      : at(scrim, 0, reduced ? 0 : 200);
    leave.start(({ finished }) => { if (finished) setShown(false); });
    return () => leave.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, reduced]);

  if (!shown) return null;
  const blob = width * 0.95;
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity: scrim, zIndex: 40 }]} accessibilityLiveRegion="polite">
      <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(3,4,7,0.82)' }]} />
      {/* the light: rises from the bottom, churns, then sweeps to the top when done */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {
        opacity: glow,
        transform: [
          { translateY: Animated.add(
            glow.interpolate({ inputRange: [0, 1], outputRange: [height * 0.3, 0] }),
            sweep.interpolate({ inputRange: [0, 1], outputRange: [0, -height * 0.78] })) },
          { scale: sweep.interpolate({ inputRange: [0, 1], outputRange: [1, 1.3] }) },
        ],
      }]}>
        <Blob color="rgba(52,80,230,0.95)" x="18%" period={2200} size={blob} phase={0.2} height={height} reduced={reduced} />
        <Blob color="rgba(40,170,255,0.9)" x="80%" period={2900} size={blob} phase={0.7} height={height} reduced={reduced} />
        <Blob color="rgba(225,238,255,0.85)" x="52%" period={3400} size={blob * 0.8} phase={0.45} height={height} reduced={reduced} />
      </Animated.View>
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }]}>
        <Animated.View style={{ opacity: text, alignItems: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {finished ? (
              <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#F2F6FF', alignItems: 'center', justifyContent: 'center' }}>
                <Feather name="check" size={11} color="#0A0A0B" />
              </View>
            ) : (
              <ActivityIndicator size="small" color="#DDE7FF" />
            )}
            <T size={15} color="#F2F6FF">{finished ?? lastLabel.current}</T>
          </View>
          {!finished && !!detail && <T size={12} color={C.muted} style={{ marginTop: 8, textAlign: 'center', lineHeight: 17 }}>{detail}</T>}
        </Animated.View>
      </View>
    </Animated.View>
  );
}
