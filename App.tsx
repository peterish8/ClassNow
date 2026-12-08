import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Appearance,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFonts, Manrope_500Medium, Manrope_700Bold } from '@expo-google-fonts/manrope';
import * as ImagePicker from 'expo-image-picker';
import {
  Button,
  DayStrip,
  DayTimeline,
  EventRow,
  Field,
  Glass,
  Icon,
  IconButton,
  S,
  T,
  ThemeProvider,
  usePalette,
  useThemeMode,
} from './src/ui';
import type { ThemeMode } from './src/ui';
import { engine, nativeReady, type NanoStatus, type Status } from './src/native';
import {
  type Week,
  type Event,
  type ParsedDocument,
  type Quad,
  type ScanDocument,
  KINDS,
  dateKey,
  dateFrom,
  shift,
  monday,
  stamp,
  forDay,
  stateAt,
  isClass,
  remaining,
  formatTime,
  validate,
  parseDocument,
  parseNanoDocument,
  evaluateImport,
  CorrectionDictionary,
  validDate,
  redate,
} from './src/schedule';
import { demoWeek } from './src/demo';
import { ImportSource } from './src/ImportSource';
import { Updates } from './src/Updates';

type Page = 'today' | 'week' | 'review' | 'settings';
const emptyStatus: Status = { notifications: false, exact: false, enabled: true, snoozeUntil: 0 };
const dayTitle = (value: string) => validDate(value)
  ? dateFrom(value).toLocaleDateString('en-GB', { weekday: 'long', month: 'short', day: 'numeric' })
  : 'Invalid date';
const shortDate = (value: string) => validDate(value)
  ? dateFrom(value).toLocaleDateString('en-GB', { month: 'short', day: 'numeric' })
  : value;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

function savedWeek(): Week | null {
  try {
    const raw = engine().loadSchedule();
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function savedTheme(): ThemeMode {
  try {
    return engine().getTheme() === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export default function App() {
  const [fontsLoaded] = useFonts({ ManropeMedium: Manrope_500Medium, ManropeBold: Manrope_700Bold });
  const [theme, setTheme] = useState<ThemeMode>(savedTheme);

  useEffect(() => {
    Appearance.setColorScheme(theme);
  }, [theme]);

  const changeTheme = async (value: ThemeMode) => {
    setTheme(value);
    Appearance.setColorScheme(value);
    try {
      await engine().setTheme(value);
    } catch {
      // The chosen theme stays active for this session if native storage is unavailable.
    }
  };

  return (
    <SafeAreaProvider>
      <ThemeProvider value={theme}>
        <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />
        {fontsLoaded ? (
          <Root onThemeChange={changeTheme} />
        ) : (
          <View style={{ flex: 1, backgroundColor: '#101318', justifyContent: 'center' }}>
            <ActivityIndicator color="#A9C8FF" />
          </View>
        )}
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Root({ onThemeChange }: { onThemeChange: (theme: ThemeMode) => void }) {
  const C = usePalette();
  const theme = useThemeMode();
  const [week, setWeek] = useState<Week | null>(savedWeek);
  const [page, setPage] = useState<Page>('today');
  const [now, setNow] = useState(Date.now());
  const today = dateKey(new Date(now));
  const [selected, setSelected] = useState(() => dateKey(new Date()));
  const [allDays, setAllDays] = useState(false);
  const [status, setStatus] = useState<Status>(emptyStatus);
  const [draft, setDraft] = useState<Week | null>(null);
  const [draftDay, setDraftDay] = useState(0);
  const [startInput, setStartInput] = useState('');
  const [weekInput, setWeekInput] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [scan, setScan] = useState<ScanDocument | null>(null);
  const [parsedImport, setParsedImport] = useState<ParsedDocument | null>(null);
  const [pending, setPending] = useState<string[]>([]);
  const [resolvedRegions, setResolvedRegions] = useState<string[]>([]);
  const [highlight, setHighlight] = useState<Quad>([]);
  const [readingCell, setReadingCell] = useState(false);
  const [cellText, setCellText] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [uri, setUri] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Event | null>(null);
  const [preview, setPreview] = useState(false);
  const [nano, setNano] = useState<NanoStatus | null>(null);
  const [downloadingNano, setDownloadingNano] = useState(false);

  const refreshNano = useCallback(async () => {
    if (!nativeReady) return;
    try {
      setNano(JSON.parse(await engine().nanoStatus()) as NanoStatus);
    } catch {
      // Keep the last known Gemini Nano status if unavailable.
    }
  }, []);

  useEffect(() => {
    if (page === 'settings') void refreshNano();
  }, [page, refreshNano]);

  const readStatus = useCallback(() => {
    try {
      setStatus(JSON.parse(engine().status()));
    } catch {
      // Keep the last known notification state if Android is unavailable.
    }
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      readStatus();
    }, 15_000);
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        setNow(Date.now());
        readStatus();
        void refreshNano();
        if (nativeReady) void engine().refresh().catch(() => {});
      }
    });
    readStatus();
    void refreshNano();
    if (nativeReady) void engine().refresh().then(readStatus).catch(() => {});
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [readStatus, refreshNano]);

  const back = useCallback(() => {
    if (edit) {
      setEdit(null);
      return true;
    }
    if (busy) return true;
    if (page === 'today') return false;
    if (page === 'review') {
      Alert.alert('Discard changes?', 'Your saved timetable will not change.', [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: () => { setDraft(null); setPage('today'); } },
      ]);
      return true;
    }
    setPage('today');
    return true;
  }, [page, edit, busy]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', back);
    return () => sub.remove();
  }, [back]);

  const showDraft = (value: Week, notes: string[] = [], image: string | null = null, document: ScanDocument | null = null, parsed: ParsedDocument | null = null) => {
    setDraft(value);
    setDraftDay(0);
    setStartInput(value.startDate);
    setWeekInput(String(value.week));
    setWarnings(notes);
    setUri(image);
    setScan(document);
    setParsedImport(parsed);
    setPending(parsed?.review.filter(item => item.requiresReview).map(item => item.eventId) ?? []);
    setResolvedRegions([]);
    setHighlight([]);
    setCellText(null);
    setReviewed(false);
    setPage('review');
  };

  const importImage = async (camera = false) => {
    if (busy) return;
    try {
      if (camera) {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          Alert.alert('Camera access', 'Allow camera access or import an existing image.');
          return;
        }
      }
      const options = { mediaTypes: ['images'] as ImagePicker.MediaType[], quality: 1 };
      const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled) return;
      const image = result.assets[0].uri;
      setBusy(true);
      const dictionary = CorrectionDictionary.fromJSON(engine().loadDictionary());

      // Gemini Nano goes first once it has been downloaded on this device; the
      // pixel pipeline only runs when Nano is unavailable or returns nothing.
      const runNano = async (): Promise<boolean> => {
        const parsed = parseNanoDocument(await engine().scanNano(image, monday()), monday(), dictionary);
        if (!parsed.week.events.length) return false;
        showDraft(parsed.week, parsed.warnings, image, null, parsed);
        return true;
      };

      const runPixelScan = async (): Promise<{ document: ScanDocument; warnings: string[] } | null> => {
        const document = JSON.parse(await engine().scan(image)) as ScanDocument;
        const parsed = parseDocument(document, monday(), dictionary);
        const assessment = evaluateImport(parsed);
        const empty = assessment.status === 'UNREADABLE_IMAGE' || assessment.status === 'UNSUPPORTED_LAYOUT' || !parsed.week.events.length;
        if (empty) return { document, warnings: assessment.warnings };
        showDraft(parsed.week, parsed.warnings, image, document, parsed);
        return null;
      };

      const currentNano = JSON.parse(await engine().nanoStatus()) as NanoStatus;
      setNano(currentNano);
      const nanoReady = currentNano.status === 'available' && currentNano.enabled;
      let nanoError: string | null = null;
      if (nanoReady) {
        try {
          if (await runNano()) return;
        } catch (error) {
          console.warn('[ClassNow Gemini Nano]', error);
          nanoError = message(error);
        }
      }

      try {
        const failed = await runPixelScan();
        if (failed) {
          const extra = nanoError
            ? [`Gemini Nano could not read this image: ${nanoError}`]
            : currentNano.status === 'downloadable'
              ? ['Download Gemini Nano in Settings to read tricky timetables.']
              : [];
          showDraft(
            { week: 1, startDate: monday(), events: [] },
            ['Automatic extraction could not identify the timetable. Use the image to enter the schedule manually.', ...extra, ...failed.warnings],
            image,
            failed.document,
          );
        }
      } catch (error) {
        console.warn('[ClassNow OCR scan]', error);
        showDraft(
          { week: 1, startDate: monday(), events: [] },
          ['We couldn’t read this timetable automatically. Crop the full table with its date and time headings, then try again or add entries manually.'],
          image,
        );
      }
    } catch (error) {
      Alert.alert('Import failed', message(error));
    } finally {
      setBusy(false);
    }
  };

  const openGallery = () => void importImage();

  const manual = () => showDraft({ week: 1, startDate: monday(), events: [] });
  const current = preview ? demoWeek(monday(new Date(now))) : week;
  const openWeek = (day = today) => {
    if (!current) return;
    setSelected(day >= current.startDate && day <= shift(current.startDate, 6) ? day : current.startDate);
    setAllDays(false);
    setPage('week');
  };

  const askNotifications = async () => {
    try {
      if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
        await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      }
      await engine().refresh();
      readStatus();
      if (!JSON.parse(engine().status()).notifications) engine().openNotificationSettings();
    } catch (error) {
      Alert.alert('Notifications', message(error));
    }
  };

  const save = async () => {
    if (!draft || busy) return;
    const value = { ...draft, week: Number(weekInput), startDate: startInput };
    const errors = validate(value);
    if (errors.length) {
      Alert.alert('Check your timetable', errors.slice(0, 8).join('\n'));
      return;
    }
    if (!reviewed) {
      Alert.alert('Confirm the review', 'Check each day and confirm the schedule before saving.');
      return;
    }
    if (pending.length) {
      Alert.alert('Review highlighted entries', 'Open each marked entry and confirm its date and times, or delete it if it is incorrect.');
      return;
    }
    if (parsedImport?.unresolved.length && pendingRegions.length) {
      Alert.alert('Review unread cells', 'Review the marked cells and add any missing events before saving.');
      return;
    }
    setBusy(true);
    try {
      await engine().saveSchedule(JSON.stringify(value));
      if (parsedImport) {
        try {
          const dictionary = CorrectionDictionary.fromJSON(engine().loadDictionary());
          for (const event of value.events) {
            if (isClass(event)) dictionary.learn(event.subject, 'subject');
            if (event.faculty) dictionary.learn(event.faculty, 'faculty');
          }
          await engine().saveDictionary(dictionary.toJSON());
        } catch (error) {
          console.warn('[ClassNow correction dictionary]', error);
        }
      }
      setWeek(value);
      setPreview(false);
      setDraft(null);
      setPage('today');
      readStatus();
      if (!JSON.parse(engine().status()).notifications) await askNotifications();
    } catch (error) {
      Alert.alert('Could not save', message(error));
    } finally {
      setBusy(false);
    }
  };

  const applyEdit = () => {
    if (!draft || !edit) return;
    const value = {
      ...draft,
      events: [...draft.events.filter(event => event.id !== edit.id), { ...edit, subject: edit.subject.trim(), faculty: edit.faculty.trim() }],
    };
    setDraft(value);
    setPending(ids => ids.filter(id => id !== edit.id));
    setReviewed(false);
    setEdit(null);
  };

  const makeEvent = () => {
    if (!draft) return;
    setEdit({
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      date: shift(draft.startDate, draftDay),
      subject: '',
      faculty: '',
      start: '09:30',
      end: '10:30',
      type: 'CLASS',
    });
  };

  const pendingRegions = parsedImport?.unresolved.filter(region => !resolvedRegions.includes(region.regionId)) ?? [];
  const editItem = parsedImport?.review.find(item => item.eventId === edit?.id);
  const nextPending = draft?.events.find(event => pending.includes(event.id));

  const openEntry = (event: Event) => {
    const item = parsedImport?.review.find(candidate => candidate.eventId === event.id);
    setHighlight(item?.quad ?? []);
    setCellText(null);
    setEdit({ ...event });
  };

  const rereadCell = async (cellId: string) => {
    const bounds = scan?.cells.find(cell => cell.id === cellId)?.bounds;
    if (!bounds || !uri || readingCell) return;
    setCellText(null);
    setReadingCell(true);
    try {
      const raw = await engine().readCell(uri, bounds.left, bounds.top, bounds.right, bounds.bottom);
      const result = JSON.parse(raw) as { text?: string };
      setCellText(result.text?.trim() || 'No readable text was found in this cell.');
    } catch (error) {
      setCellText(message(error));
    } finally {
      setReadingCell(false);
    }
  };

  const toggleNotifications = async () => {
    try {
      await engine().setEnabled(!status.enabled);
      readStatus();
    } catch (error) {
      Alert.alert('Notification settings', message(error));
    }
  };

  const toggleNano = async () => {
    if (!nano) return;
    try {
      const next = !nano.enabled;
      await engine().setNanoEnabled(next);
      setNano({ ...nano, enabled: next });
    } catch (error) {
      Alert.alert('Gemini Nano', message(error));
    }
  };

  const downloadNano = async () => {
    if (downloadingNano || !nativeReady) return;
    setDownloadingNano(true);
    const poll = setInterval(() => void refreshNano(), 1000);
    try {
      setNano(JSON.parse(await engine().downloadNano()) as NanoStatus);
    } catch (error) {
      Alert.alert('Gemini Nano download', message(error));
    } finally {
      clearInterval(poll);
      setDownloadingNano(false);
      void refreshNano();
    }
  };

  const rereadWithNano = async () => {
    if (!uri || busy) return;
    setBusy(true);
    try {
      const dictionary = CorrectionDictionary.fromJSON(engine().loadDictionary());
      const parsed = parseNanoDocument(await engine().scanNano(uri, monday()), monday(), dictionary);
      if (!parsed.week.events.length) {
        Alert.alert('Gemini Nano', 'Could not extract sessions from this image.');
        return;
      }
      showDraft(parsed.week, parsed.warnings, uri, null, parsed);
    } catch (error) {
      Alert.alert('Gemini Nano', message(error));
    } finally {
      setBusy(false);
    }
  };

  const todayEvents = forDay(current, today);
  const { active, next, done } = stateAt(todayEvents, now);
  const teaching = todayEvents.filter(isClass);
  const inWeek = !!current && today >= current.startDate && today <= shift(current.startDate, 6);
  const currentEvent = active ?? next;
  const currentLabel = active
    ? active.type === 'BREAK' ? 'ON BREAK' : active.type === 'OFF' ? 'DAY OFF' : active.type === 'REVISION' ? 'REVISION' : 'IN CLASS'
    : next ? 'UP NEXT' : 'NO CLASSES';
  const currentDetail = active
    ? active.type === 'BREAK' ? 'Take a moment to recharge.' : `${formatTime(active.start)} – ${formatTime(active.end)}`
    : next ? `Starts at ${formatTime(next.start)}` : 'Enjoy the rest of your day.';
  const currentCountdown = active
    ? remaining(stamp(active.date, active.end) - now)
    : next ? remaining(stamp(next.date, next.start) - now) : '';

  const header = (title: string, subtitle: string) => (
    <View style={[S.row, { marginBottom: 18 }]}>
      <IconButton name="arrow-left" label="Back" onPress={back} />
      <View style={{ flex: 1 }}>
        <T display size={24}>{title}</T>
        <T color={C.muted} size={12} style={{ marginTop: 3 }}>{subtitle}</T>
      </View>
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top', 'bottom']}>
      <ScrollView key={page} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 10, paddingBottom: 24 }}>
        {page === 'today' && (
          <>
            <View style={[S.between, { marginBottom: 22 }]}>
              <View style={S.row}>
                <Image source={require('./assets/mark.png')} style={{ width: 34, height: 34 }} resizeMode="contain" />
                <T display size={22}>ClassNow</T>
              </View>
              <View style={S.row}>
                <IconButton name="image" label="Import timetable" onPress={openGallery} />
                <IconButton name="settings" label="Settings" onPress={() => setPage('settings')} />
              </View>
            </View>

            <T display size={28}>{dayTitle(today)}</T>
            <T color={C.muted} style={{ marginTop: 4 }}>{current ? `Week ${current.week} · ${teaching.length} sessions` : 'Your weekly timetable'}</T>

            {current ? (
              <>
                {preview && (
                  <Glass style={{ padding: 12, marginTop: 14, marginBottom: -5 }}>
                    <View style={S.between}>
                      <T size={12} color={C.accent}>Sample preview · no alerts scheduled</T>
                      <Pressable accessibilityRole="button" onPress={() => setPreview(false)}><T bold size={12} color={C.accent}>Exit</T></Pressable>
                    </View>
                  </Glass>
                )}
                <DayStrip week={current} selected={today} today={today} onSelect={openWeek} />

                <Glass active={!!active && isClass(active)} style={{ padding: 15, marginBottom: 21 }}>
                  <View style={[S.between, { alignItems: 'flex-start' }]}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <T size={10} bold color={C.accent} style={{ letterSpacing: 1 }}>{currentLabel}</T>
                      <T display size={21} lines={1} style={{ marginTop: 7 }}>{currentEvent?.subject ?? (inWeek ? 'Nothing scheduled' : 'New week')}</T>
                      <T size={12} color={C.muted} style={{ marginTop: 4 }}>{currentEvent?.faculty || currentDetail}</T>
                    </View>
                    <View style={{ alignItems: 'flex-end', paddingLeft: 8 }}>
                      <T display size={21} style={{ fontVariant: ['tabular-nums'] }}>{new Date(now).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</T>
                      {!!currentCountdown && <T size={11} color={C.muted} style={{ marginTop: 4 }}>{currentCountdown} {active ? 'left' : 'to go'}</T>}
                    </View>
                  </View>
                  {!!currentEvent && <T size={11} color={C.dim} style={{ marginTop: 7 }}>{currentDetail}</T>}
                </Glass>

                <View style={[S.between, { marginBottom: 9 }]}>
                  <T display size={20}>Today</T>
                  <T color={C.muted} size={12}>{done.length}/{teaching.length} classes done</T>
                </View>
                {todayEvents.length ? (
                  <DayTimeline events={todayEvents} now={now} activeId={active?.id} />
                ) : (
                  <Glass style={{ padding: 16 }}>
                    <T bold>No sessions today</T>
                    <T color={C.muted} size={12} style={{ marginTop: 5 }}>Enjoy the open space in your day.</T>
                  </Glass>
                )}
                <Button secondary icon="calendar" label="View full week" onPress={() => openWeek()} />
                {!preview && status.enabled && (!status.notifications || !status.exact) && (
                  <Pressable accessibilityRole="button" onPress={() => setPage('settings')} style={{ paddingVertical: 14 }}>
                    <T color={C.accent} size={12}>Finish notification setup in Settings ›</T>
                  </Pressable>
                )}
              </>
            ) : (
              <>
                <Glass style={{ padding: 19, marginTop: 20 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View style={{ width: 42, height: 42, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accentSurface }}>
                      <Icon name="calendar" color={C.accent} size={20} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <T display size={20}>Start with your week.</T>
                      <T size={12} color={C.muted} style={{ marginTop: 4, lineHeight: 18 }}>Choose a timetable image. ClassNow reads it on this device.</T>
                    </View>
                  </View>
                  <View style={{ height: 17 }} />
                  <Button label="Import timetable" icon="image" onPress={openGallery} />
                  <View style={{ height: 9 }} />
                  <Button secondary label="Enter it manually" icon="edit-3" onPress={manual} />
                </Glass>
                <Pressable accessibilityRole="button" onPress={() => setPreview(true)} style={{ padding: 17, alignItems: 'center' }}>
                  <T bold color={C.accent}>See a sample week</T>
                </Pressable>
                <T color={C.dim} size={11} style={{ textAlign: 'center' }}>Private and offline. Your timetable stays on this phone.</T>
              </>
            )}
          </>
        )}

        {page === 'week' && current && (
          <>
            {header(`Week ${current.week}`, `${shortDate(current.startDate)} – ${shortDate(shift(current.startDate, 6))}`)}
            <DayStrip week={current} selected={selected} today={today} onSelect={day => { setSelected(day); setAllDays(false); }} />
            <View style={[S.between, { marginBottom: 13 }]}>
              <T display size={21}>{allDays ? 'All seven days' : dayTitle(selected)}</T>
              <Pressable accessibilityRole="button" accessibilityState={{ selected: allDays }} onPress={() => setAllDays(!allDays)} style={{ paddingVertical: 9, paddingHorizontal: 12, borderRadius: 12, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border }}>
                <T bold size={11} color={C.accent}>{allDays ? 'One day' : 'All days'}</T>
              </Pressable>
            </View>
            {(allDays ? Array.from({ length: 7 }, (_, i) => shift(current.startDate, i)) : [selected]).map(day => {
              const events = forDay(current, day);
              return (
                <View key={day} style={{ marginBottom: allDays ? 18 : 5 }}>
                  {allDays && <T display size={17} style={{ marginBottom: 9 }}>{dayTitle(day)}</T>}
                  {events.length ? (
                    <DayTimeline events={events} now={day === today ? now : undefined} activeId={day === today ? active?.id : undefined} />
                  ) : (
                    <Glass style={{ padding: 15 }}><T bold>No sessions</T><T color={C.muted} size={12} style={{ marginTop: 4 }}>Nothing scheduled for this day.</T></Glass>
                  )}
                </View>
              );
            })}
            {!preview && <Button secondary icon="edit-3" label="Edit timetable" onPress={() => showDraft(current)} />}
          </>
        )}

        {page === 'review' && draft && (
          <>
            {header('Review timetable', 'Check each day before saving')}
            {uri && <ImportSource uri={uri} source={scan?.source} highlight={highlight} />}
            {uri && nano?.status === 'available' && nano.enabled && parsedImport?.engine !== 'gemini-nano' && (
              <View style={{ marginBottom: 11 }}>
                <Button secondary icon="cpu" label="Re-read with Gemini Nano" onPress={() => void rereadWithNano()} />
              </View>
            )}
            <View style={{ flexDirection: 'row', gap: 9, marginBottom: 11 }}>
              <Field label="Week number" value={weekInput} keyboardType="number-pad" onChangeText={value => { setWeekInput(value); setReviewed(false); }} />
              <Field label="Monday · YYYY-MM-DD" value={startInput} autoCapitalize="none" onChangeText={value => { setStartInput(value); setReviewed(false); if (validDate(value)) setDraft(old => old ? redate(old, value) : old); }} />
            </View>
            {!!warnings.length && (
              <Glass style={{ padding: 13, marginBottom: 8 }}>
                <T color={C.notice} bold>Check the scan</T>
                {warnings.map((warning, index) => <T key={index} size={12} color={C.muted} style={{ marginTop: 6, lineHeight: 18 }}>• {warning}</T>)}
              </Glass>
            )}
            {parsedImport && <T color={C.muted} size={12} style={{ marginBottom: 12 }}>
              {draft.events.length} entries · {pending.length + pendingRegions.length} to check
            </T>}
            {nextPending && <View style={{ marginBottom: 12 }}>
              <Button secondary label="Review next flagged entry" icon="arrow-right" onPress={() => openEntry(nextPending)} />
            </View>}
            {pendingRegions.map(region => (
              <Glass key={region.regionId} style={{ padding: 12, marginBottom: 9, gap: 8 }}>
                <T bold color={C.notice}>{region.text || 'Unread cell'}</T>
                <T size={12} color={C.muted}>{region.reason}</T>
                <Button secondary label="Show source cell" onPress={() => { setHighlight(region.quad); setCellText(null); }} />
                <Button secondary label={readingCell ? 'Rescanning…' : 'Rescan cell'} disabled={readingCell} onPress={() => {
                  setHighlight(region.quad);
                  void rereadCell(region.cellId);
                }} />
                {cellText && JSON.stringify(highlight) === JSON.stringify(region.quad) && <T size={12}>{cellText}</T>}
                <Button secondary label="Mark reviewed" onPress={() => setResolvedRegions(ids => [...ids, region.regionId])} />
              </Glass>
            ))}
            <DayStrip week={draft} selected={shift(draft.startDate, draftDay)} today={today} onSelect={day => setDraftDay(Array.from({ length: 7 }, (_, i) => shift(draft.startDate, i)).indexOf(day))} />
            <View style={[S.between, { marginBottom: 9 }]}>
              <T display size={20}>{dayTitle(shift(draft.startDate, draftDay))}</T>
              <T color={C.muted} size={11}>{forDay(draft, shift(draft.startDate, draftDay)).length} entries</T>
            </View>
            {forDay(draft, shift(draft.startDate, draftDay)).map(event => {
              return (
                <View key={event.id}>
                  {pending.includes(event.id) && <T bold size={11} color={C.notice}>Review this entry</T>}
                  <EventRow event={event} onPress={() => openEntry(event)} />
                </View>
              );
            })}
            <View style={{ marginTop: 4 }}><Button secondary label="Add entry" icon="plus" onPress={makeEvent} /></View>
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: reviewed }} onPress={() => setReviewed(!reviewed)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 16 }}>
              <Icon name={reviewed ? 'check-square' : 'square'} color={reviewed ? C.accent : C.muted} />
              <T size={12} bold style={{ flex: 1 }}>I checked all seven days against the image.</T>
            </Pressable>
            <Button label="Save timetable" icon="check" onPress={save} disabled={!reviewed || busy} />
          </>
        )}

        {page === 'settings' && (
          <>
            {header('Settings', 'A few things you can adjust')}
            <T display size={19} style={{ marginBottom: 9 }}>Appearance</T>
            <Glass style={{ padding: 5, flexDirection: 'row', marginBottom: 23 }}>
              {(['dark', 'light'] as const).map(mode => (
                <Pressable
                  key={mode}
                  accessibilityRole="button"
                  accessibilityState={{ selected: mode === theme }}
                  onPress={() => void onThemeChange(mode)}
                  style={{ flex: 1, minHeight: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: mode === theme ? C.accentSurface : 'transparent' }}
                >
                  <T bold size={13} color={mode === theme ? C.accent : C.muted}>{mode === 'dark' ? 'Dark' : 'Light'}</T>
                </Pressable>
              ))}
            </Glass>

            <T display size={19} style={{ marginBottom: 9 }}>Class alerts</T>
            <Glass style={{ padding: 15 }}>
              <View style={S.between}>
                <View style={{ flex: 1, gap: 4 }}>
                  <T bold size={15}>Notifications</T>
                  <T color={C.muted} size={11}>Quiet reminders during a class.</T>
                </View>
                <Pressable accessibilityRole="switch" accessibilityState={{ checked: status.enabled }} accessibilityLabel="Class notifications" onPress={toggleNotifications} style={{ width: 47, height: 28, backgroundColor: status.enabled ? C.accentSurface : C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 16, padding: 3, alignItems: status.enabled ? 'flex-end' : 'flex-start', justifyContent: 'center' }}>
                  <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: status.enabled ? C.accent : C.dim }} />
                </Pressable>
              </View>
              <View style={{ height: 1, backgroundColor: C.border, marginVertical: 14 }} />
              <T bold>Notification access</T>
              <T color={status.notifications ? C.green : C.muted} size={11} style={{ marginTop: 4, marginBottom: 10 }}>{status.notifications ? 'Allowed' : 'Not allowed'}</T>
              <Button secondary icon="bell" label={status.notifications ? 'Notification settings' : 'Allow notifications'} onPress={askNotifications} />
              <View style={{ height: 1, backgroundColor: C.border, marginVertical: 14 }} />
              <T bold>Exact alarms</T>
              <T color={status.exact ? C.green : C.muted} size={11} style={{ marginTop: 4, marginBottom: 10 }}>{status.exact ? 'Allowed' : 'May need permission on Android 14+'}</T>
              <Button secondary icon="clock" label="Manage exact alarms" onPress={() => { try { engine().openExactAlarmSettings(); } catch (error) { Alert.alert('Exact alarms', message(error)); } }} />
              <T color={C.muted} size={11} style={{ marginTop: 12, lineHeight: 17 }}>Battery saver can delay reminders. You can change this in Android settings.</T>
            </Glass>

            <T display size={19} style={{ marginTop: 23, marginBottom: 9 }}>Timetable</T>
            <Button secondary icon="image" label="Import new image" onPress={openGallery} />
            <View style={{ height: 8 }} />
            <Button secondary icon="camera" label="Take timetable photo" onPress={() => void importImage(true)} />
            {week && <>
              <View style={{ height: 8 }} />
              <Button secondary icon="edit-3" label="Edit saved timetable" onPress={() => showDraft(week)} />
              <View style={{ height: 8 }} />
              <Button secondary icon="trash-2" label="Clear saved timetable" onPress={() => Alert.alert('Clear timetable?', 'Scheduled class reminders will be cancelled.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Clear', style: 'destructive', onPress: async () => {
                  try {
                    await engine().clearSchedule();
                    setWeek(null);
                    readStatus();
                    setPage('today');
                  } catch (error) {
                    Alert.alert('Could not clear', message(error));
                  }
                } },
              ])} />
            </>}
            <T display size={19} style={{ marginTop: 23, marginBottom: 9 }}>AI scanner</T>
            <Glass style={{ padding: 15, gap: 10 }}>
              <View style={S.between}>
                <View style={{ flex: 1, gap: 4 }}>
                  <T bold size={15}>Gemini Nano</T>
                  <T color={nano?.status === 'available' ? C.green : C.muted} size={11}>
                    {nano?.status === 'available'
                      ? `Ready on device${nano.model ? ` · ${nano.model}` : ''}`
                      : downloadingNano || nano?.status === 'downloading'
                        ? (nano?.totalBytes ? `Downloading… ${Math.round((nano.downloadedBytes / nano.totalBytes) * 100)}%` : 'Downloading…')
                        : nano?.status === 'downloadable'
                          ? 'Available to download'
                          : 'Not supported on this device'}
                  </T>
                </View>
                {nano?.status === 'available' && (
                  <Pressable accessibilityRole="switch" accessibilityState={{ checked: nano.enabled }} accessibilityLabel="Use Gemini Nano" onPress={toggleNano} style={{ width: 47, height: 28, backgroundColor: nano.enabled ? C.accentSurface : C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 16, padding: 3, alignItems: nano.enabled ? 'flex-end' : 'flex-start', justifyContent: 'center' }}>
                    <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: nano.enabled ? C.accent : C.dim }} />
                  </Pressable>
                )}
              </View>
              <T color={C.muted} size={11} style={{ lineHeight: 17 }}>
                Uses Android AICore on supported phones. Once downloaded, Gemini Nano reads every timetable first and the offline table scanner is used only if it fails.
              </T>
              {nano?.status === 'available' ? (
                <Button secondary icon="refresh-cw" label="Check again" onPress={() => void refreshNano()} />
              ) : (
                <Button
                  icon="download"
                  label={downloadingNano || nano?.status === 'downloading' ? 'Downloading…' : 'Download Gemini Nano'}
                  disabled={downloadingNano || nano?.status === 'downloading'}
                  onPress={() => void downloadNano()}
                />
              )}
              {nano?.status !== 'available' && (
                <Button secondary icon="refresh-cw" label="Check availability" onPress={() => void refreshNano()} />
              )}
              {!!nano?.error && <T size={11} color={C.notice} style={{ lineHeight: 16 }}>{nano.error}</T>}
            </Glass>
            <Updates />
            <T color={C.dim} size={11} style={{ marginTop: 20, lineHeight: 17 }}>ClassNow · Your timetable is stored locally. No account or upload.</T>
          </>
        )}
      </ScrollView>

      {busy && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: C.bg + 'E8', alignItems: 'center', justifyContent: 'center', padding: 24, gap: 13 }]}>
          <ActivityIndicator size="large" color={C.accent} />
          <T display size={22}>{page === 'review' ? 'Saving timetable…' : 'Reading your timetable…'}</T>
          <T color={C.muted} size={12} style={{ textAlign: 'center' }}>On-device processing. Nothing is uploaded.</T>
        </View>
      )}

      <Modal visible={!!edit} animationType="slide" onRequestClose={() => setEdit(null)} transparent>
        <KeyboardAvoidingView style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#0009' }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={{ backgroundColor: C.surface, borderTopLeftRadius: 25, borderTopRightRadius: 25, padding: 19, maxHeight: '90%', borderWidth: 1, borderColor: C.border }}>
            {edit && <ScrollView keyboardShouldPersistTaps="handled">
              <View style={[S.between, { marginBottom: 17 }]}>
                <T display size={22}>Edit session</T>
                <IconButton name="x" label="Close editor" onPress={() => setEdit(null)} />
              </View>
              {editItem && uri && <>
                <ImportSource uri={uri} source={scan?.source} highlight={editItem.quad} compact />
                {editItem.warnings.map(warning => <T key={warning} size={12} color={C.notice} style={{ marginBottom: 6 }}>{warning}</T>)}
                {editItem.suggestions.subject && editItem.suggestions.subject !== edit.subject && <Button
                  secondary label={`Use “${editItem.suggestions.subject}”`}
                  onPress={() => setEdit({ ...edit, subject: editItem.suggestions.subject! })}
                />}
                {editItem.suggestions.faculty && editItem.suggestions.faculty !== edit.faculty && <Button
                  secondary label={`Use “${editItem.suggestions.faculty}”`}
                  onPress={() => setEdit({ ...edit, faculty: editItem.suggestions.faculty! })}
                />}
                <Button secondary label={readingCell ? 'Rescanning…' : 'Rescan source cell'} disabled={readingCell} onPress={() => void rereadCell(editItem.cellId)} />
                {cellText && <T size={12} style={{ marginVertical: 7 }}>{cellText}</T>}
                <View style={{ height: 12 }} />
              </>}
              <Field label="Subject" value={edit.subject} onChangeText={value => setEdit({ ...edit, subject: value })} />
              <View style={{ height: 10 }} />
              <Field label="Faculty (optional)" value={edit.faculty} onChangeText={value => setEdit({ ...edit, faculty: value })} />
              <View style={{ height: 10 }} />
              <Field label="Date · YYYY-MM-DD" value={edit.date} onChangeText={value => setEdit({ ...edit, date: value })} />
              <View style={{ height: 10 }} />
              <View style={{ flexDirection: 'row', gap: 9 }}>
                <Field label="Start · 24h HH:MM" value={edit.start} onChangeText={value => setEdit({ ...edit, start: value })} />
                <Field label="End · 24h HH:MM" value={edit.end} onChangeText={value => setEdit({ ...edit, end: value })} />
              </View>
              <T color={C.muted} size={11} bold style={{ marginTop: 15, marginBottom: 7 }}>Entry type</T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 17 }}>
                {KINDS.map(kind => <Pressable key={kind} onPress={() => setEdit({ ...edit, type: kind })} style={{ paddingHorizontal: 10, paddingVertical: 8, borderRadius: 11, backgroundColor: edit.type === kind ? C.accentSurface : C.bg, borderWidth: 1, borderColor: edit.type === kind ? C.accent : C.border }}>
                  <T bold size={11} color={edit.type === kind ? C.accent : C.muted}>{kind}</T>
                </Pressable>)}
              </View>
              <Button label={pending.includes(edit.id) ? 'Confirm entry' : 'Apply changes'} icon="check" onPress={applyEdit} />
              <Pressable accessibilityRole="button" onPress={() => { setDraft(old => old ? { ...old, events: old.events.filter(event => event.id !== edit.id) } : old); setPending(ids => ids.filter(id => id !== edit.id)); setReviewed(false); setEdit(null); }} style={{ padding: 15, alignItems: 'center' }}>
                <T color={C.danger} bold>Delete entry</T>
              </Pressable>
            </ScrollView>}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}
