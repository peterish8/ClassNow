import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  Share,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFonts, Manrope_500Medium, Manrope_600SemiBold } from '@expo-google-fonts/manrope';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import {
  Button,
  DaySegments,
  DayStrip,
  DayTimeline,
  EventRow,
  FadeIn,
  Field,
  Glass,
  Icon,
  IconButton,
  NotificationPreview,
  Press,
  S,
  SectionTitle,
  Segmented,
  Switch,
  T,
  ThemeProvider,
  glassStyle,
  palette,
  rgba,
  usePalette,
  useThemeMode,
  GlassBar,
} from './src/ui';
import type { ThemeMode } from './src/ui';
import { engine, nativeReady, type Status } from './src/native';
import {
  type Week,
  type Event,
  type ParsedDocument,
  type Quad,
  type ScanDocument,
  type UnresolvedRegion,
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
  colorFor,
  formatTime,
  validate,
  parseDocument,
  evaluateImport,
  CorrectionDictionary,
  validDate,
  redate,
  to12,
  from12,
} from './src/schedule';
import { demoWeek } from './src/demo';
import { ImportSource } from './src/ImportSource';
import { Updates } from './src/Updates';
import { cloudConfigured, cloudEnabled, cloudHintShown, extractWithCloud, markCloudHintShown, setCloudEnabled } from './src/cloud/client';
import { needsCloudReading } from './src/cloud/policy';
import { Intro, Processing } from './src/motion';
import { WEBSITE_URL, collectFromWebsite, formatCode, linkAvailable, linkCode, registerLink, resetLink } from './src/cloud/link';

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
  const [fontsLoaded, fontError] = useFonts({ ManropeMedium: Manrope_500Medium, ManropeSemiBold: Manrope_600SemiBold });
  const [intro, setIntro] = useState(true);
  const dismissIntro = useCallback(() => setIntro(false), []);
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
        <StatusBar style={intro || theme === 'dark' ? 'light' : 'dark'} />
        {fontsLoaded || fontError ? (
          <>
            <Root onThemeChange={changeTheme} />
            {intro && <Intro onDone={dismissIntro} />}
          </>
        ) : (
          <View style={{ flex: 1, backgroundColor: '#000' }} />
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
  // Review is confirmed one day at a time (indices 0–6 from Monday); saving needs all seven.
  const [checkedDays, setCheckedDays] = useState<number[]>([]);
  const reviewed = checkedDays.length === 7;
  const setReviewed = (value: boolean) => setCheckedDays(value ? [0, 1, 2, 3, 4, 5, 6] : []);
  const uncheckDate = (date: string) => {
    if (!draft) return;
    const index = Array.from({ length: 7 }, (_, i) => shift(draft.startDate, i)).indexOf(date);
    setCheckedDays(days => days.filter(day => day !== index));
  };
  const [uri, setUri] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // What the processing light says when the work lands; null means it just fades.
  const doneRef = useRef<string | null>(null);
  const startProcessing = () => {
    doneRef.current = null;
    setBusy(true);
  };
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudOn, setCloudOn] = useState(cloudEnabled);
  const [placing, setPlacing] = useState<string | null>(null);
  const [edit, setEdit] = useState<Event | null>(null);
  const [preview, setPreview] = useState(false);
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
        if (nativeReady) void engine().refresh().catch(() => {});
        void checkWebsite();
      }
    });
    void checkWebsite();
    readStatus();
    if (nativeReady) void engine().refresh().then(readStatus).catch(() => {});
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [readStatus]);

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
    if (!edit) setPlacing(null);
  }, [edit]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', back);
    return () => sub.remove();
  }, [back]);

  // A timetable sent from the website opens straight in review, unless the user is mid-review.
  const pageRef = useRef(page);
  pageRef.current = page;
  const checkWebsite = async () => {
    if (!nativeReady || !linkAvailable() || pageRef.current === 'review') return;
    const sent = await collectFromWebsite().catch(() => null);
    if (sent) showDraft(sent.week, ['Sent from your laptop. Check each day, then save.', ...sent.warnings]);
  };
  const [code, setCode] = useState(() => (nativeReady ? linkCode() : ''));
  useEffect(() => { if (nativeReady && linkAvailable()) void registerLink().catch(() => {}); }, []);

  const showDraft = (value: Week, notes: string[] = [], image: string | null = null, document: ScanDocument | null = null, parsed: ParsedDocument | null = null) => {
    doneRef.current = value.events.length ? 'Timetable read' : null;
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

  const importImage = async (from: 'library' | 'camera' | 'pdf' = 'library') => {
    const camera = from === 'camera';
    setImportSheet(false);
    if (busy) return;
    try {
      if (camera) {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          Alert.alert('Camera access', 'Allow camera access or import an existing image.');
          return;
        }
      }
      let image: string;
      if (from === 'pdf') {
        const picked = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
        if (picked.canceled) return;
        startProcessing();
        // The first page becomes a sharp image, then follows the same path as a photo.
        image = await engine().renderPdf(picked.assets[0].uri, 0);
      } else {
        const options = { mediaTypes: ['images'] as ImagePicker.MediaType[], quality: 1 };
        const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
        if (result.canceled) return;
        image = result.assets[0].uri;
        startProcessing();
      }
      const dictionary = CorrectionDictionary.fromJSON(engine().loadDictionary());

      // With cloud reading switched on it reads every import first (far more accurate) and the
      // phone's reader is the fallback. With it off, nothing leaves the phone.
      let cloudNote: string | null = null;
      const cloudReady = cloudConfigured() && cloudEnabled();
      if (cloudReady) {
        const attempt = await tryCloud(image);
        if (attempt.draft) {
          showDraft(attempt.draft.week, attempt.draft.warnings, image, null, null);
          return;
        }
        cloudNote = attempt.note;
      }

      let local: { document: ScanDocument; parsed: ParsedDocument; assessment: ReturnType<typeof evaluateImport> } | null = null;
      try {
        const document = JSON.parse(await engine().scan(image)) as ScanDocument;
        const parsed = parseDocument(document, monday(), dictionary);
        local = { document, parsed, assessment: evaluateImport(parsed) };
      } catch (error) {
        console.warn('[ClassNow OCR scan]', error);
      }
      if (!cloudReady && cloudConfigured() && !cloudHintShown() && (!local || needsCloudReading(local.parsed, local.assessment))) {
        void markCloudHintShown();
        offerCloud(image);
      }

      if (local?.parsed.week.events.length) {
        showDraft(local.parsed.week, [...(cloudNote ? [cloudNote] : []), ...local.parsed.warnings], image, local.document, local.parsed);
      } else if (local && local.parsed.unresolved.length) {
        // Keep what was found: the user can place each unread cell instead of starting from nothing.
        showDraft({ week: local.parsed.week.week, startDate: local.parsed.week.startDate, events: [] },
          [...(cloudNote ? [cloudNote] : []),
            `No complete entry could be built, but ${local.parsed.unresolved.length} piece${local.parsed.unresolved.length === 1 ? '' : 's'} of text from the scan ${local.parsed.unresolved.length === 1 ? 'is' : 'are'} listed below. Place each one on a day and time, or add entries manually.`,
            ...local.assessment.warnings],
          image, local.document, local.parsed);
      } else if (local) {
        showDraft({ week: 1, startDate: monday(), events: [] },
          [...(cloudNote ? [cloudNote] : []),
            'Automatic extraction could not identify the timetable. Use the image to enter the schedule manually.', ...local.assessment.warnings],
          image, local.document);
      } else {
        showDraft(
          { week: 1, startDate: monday(), events: [] },
          [...(cloudNote ? [cloudNote] : []),
            'We couldn’t read this timetable automatically. Crop the full table with its date and time headings, then try again or add entries manually.'],
          image,
        );
      }
    } catch (error) {
      Alert.alert('Import failed', message(error));
    } finally {
      setBusy(false);
    }
  };

  const tryCloud = async (image: string) => {
    setCloudBusy(true);
    try {
      const draft = await extractWithCloud(image, monday());
      if (!draft.week.events.length) return { draft: null, note: 'Cloud reading found no timetable entries; showing the on-device result.' };
      return { draft, note: null };
    } catch (error) {
      console.warn('[ClassNow cloud reading]', error);
      return { draft: null, note: `Cloud reading did not work (${message(error)}) Showing the on-device result instead.` };
    } finally {
      setCloudBusy(false);
    }
  };

  const offerCloud = (image: string) => {
    Alert.alert(
      'Try cloud reading?',
      'This photo was hard to read on the phone. Cloud reading sends a resized copy of the photo to an online reader (Gemini, OpenRouter or Groq) for a better result. Photos leave your phone only if you turn this on.',
      [
        { text: 'Not now', style: 'cancel' },
        {
          text: 'Turn on and retry',
          onPress: async () => {
            try {
              await setCloudEnabled(true);
              setCloudOn(true);
            } catch (error) {
              Alert.alert('Cloud reading', message(error));
              return;
            }
            startProcessing();
            const attempt = await tryCloud(image);
            if (attempt.draft) showDraft(attempt.draft.week, attempt.draft.warnings, image, null, null);
            else if (attempt.note) Alert.alert('Cloud reading', attempt.note);
            setBusy(false);
          },
        },
      ],
    );
  };

  const toggleCloud = async () => {
    try {
      await setCloudEnabled(!cloudOn);
      setCloudOn(!cloudOn);
    } catch (error) {
      Alert.alert('Cloud reading', message(error));
    }
  };

  const [importSheet, setImportSheet] = useState(false);
  const openGallery = () => setImportSheet(true);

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
    startProcessing();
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
      doneRef.current = 'Saved · alerts scheduled';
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
    if (placing) setResolvedRegions(ids => [...ids, placing]);
    uncheckDate(edit.date);
    const original = draft.events.find(event => event.id === edit.id);
    if (original && original.date !== edit.date) uncheckDate(original.date);
    setEdit(null);
  };

  /** Turns an unread cell into an entry the user finishes in the normal editor. */
  const placeRegion = (region: UnresolvedRegion) => {
    if (!draft) return;
    setHighlight(region.quad);
    setCellText(null);
    setPlacing(region.regionId);
    setEdit({
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      date: shift(draft.startDate, draftDay),
      subject: region.text,
      faculty: '',
      start: '09:30',
      end: '10:30',
      type: 'CLASS',
    });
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

  const todayEvents = forDay(current, today);
  const { active, next, done } = stateAt(todayEvents, now);
  const teaching = todayEvents.filter(isClass);
  const inWeek = !!current && today >= current.startDate && today <= shift(current.startDate, 6);
  const currentEvent = active ?? next;
  const currentLabel = active
    ? active.type === 'BREAK' || active.type === 'LUNCH' ? 'On break' : active.type === 'OFF' ? 'Day off' : active.type === 'REVISION' ? 'Revision' : 'In class'
    : next ? 'Up next' : teaching.length ? 'Done for today' : 'Free day';
  const countdownMs = active ? stamp(active.date, active.end) - now : next ? stamp(next.date, next.start) - now : 0;
  const countdownMinutes = Math.max(0, Math.ceil(countdownMs / 60000));
  const countdownBig = countdownMinutes >= 60
    ? `${Math.floor(countdownMinutes / 60)}:${String(countdownMinutes % 60).padStart(2, '0')}`
    : String(countdownMinutes);
  const countdownUnit = countdownMinutes >= 60
    ? active ? 'hours left' : 'hours to go'
    : active ? 'min left' : 'min to go';
  const after = active ? todayEvents.find(event => isClass(event) && stamp(event.date, event.start) >= stamp(active.date, active.end)) : undefined;

  // The notification preview uses the same data the phone posts during a class.
  const sampleEvent = currentEvent ?? current?.events.find(isClass);
  const sampleAfter = sampleEvent ? (current?.events ?? [])
    .filter(event => event.date === sampleEvent.date && isClass(event) && event.start >= sampleEvent.end)
    .sort((a, b) => a.start.localeCompare(b.start))[0] : undefined;

  const header = (title: string, subtitle?: string) => (
    <View style={[S.row, { marginBottom: 20 }]}>
      <IconButton name="arrow-left" label="Back" onPress={back} />
      <View style={{ flex: 1 }}>
        <T display size={24}>{title}</T>
        {!!subtitle && <T color={C.muted} size={13} style={{ marginTop: 4 }}>{subtitle}</T>}
      </View>
    </View>
  );

  const settingRow = (title: string, detail: string, control: React.ReactNode, tone?: string) => (
    <View style={[S.between, { minHeight: 48 }]}>
      <View style={{ flex: 1, gap: 4, paddingRight: 8 }}>
        <T bold size={15}>{title}</T>
        <T color={tone ?? C.muted} size={12} style={{ lineHeight: 17 }}>{detail}</T>
      </View>
      {control}
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top', 'bottom']}>
      <ScrollView key={page} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 32 }}>
        {page === 'today' && (
          <FadeIn>
            <View style={[S.between, { marginBottom: 24 }]}>
              <View style={S.row}>
                <Image source={require('./assets/mark.png')} style={{ width: 32, height: 32 }} resizeMode="contain" />
                <T display size={20}>ClassNow</T>
              </View>
              <View style={[S.row, { gap: 8 }]}>
                <IconButton name="plus" label="Import timetable" onPress={openGallery} />
                <IconButton name="settings" label="Settings" onPress={() => setPage('settings')} />
              </View>
            </View>

            <T display size={30}>{dayTitle(today)}</T>
            <T color={C.muted} size={14} style={{ marginTop: 6 }}>
              {current ? `Week ${current.week} · ${teaching.length} ${teaching.length === 1 ? 'class' : 'classes'} today` : 'Your weekly timetable, at a glance'}
            </T>

            {current ? (
              <>
                {preview && (
                  <Glass style={{ paddingVertical: 10, paddingHorizontal: 14, marginTop: 16, marginBottom: -4 }}>
                    <View style={S.between}>
                      <T size={13} color={C.muted}>Sample week · no alerts scheduled</T>
                      <Press accessibilityLabel="Exit sample week" onPress={() => setPreview(false)}><T bold size={13} color={C.accent}>Exit</T></Press>
                    </View>
                  </Glass>
                )}
                <DayStrip week={current} selected={today} today={today} now={now} onSelect={openWeek} />

                <Glass strong style={{ padding: 20, marginBottom: 28 }}>
                  <View style={S.between}>
                    <T bold size={13} color={currentEvent ? C.accent : C.muted}>{currentLabel}</T>
                    {!!currentEvent && <T size={13} color={C.muted} style={S.num}>{formatTime(currentEvent.start)} – {formatTime(currentEvent.end)}</T>}
                  </View>
                  <T display size={24} lines={2} style={{ marginTop: 10 }}>
                    {currentEvent?.subject ?? (inWeek ? (teaching.length ? 'All classes finished' : 'Nothing scheduled') : 'This week isn’t loaded')}
                  </T>
                  {!!currentEvent && !!(currentEvent.faculty || currentEvent.room) && (
                    <T size={14} color={C.muted} style={{ marginTop: 6 }}>{[currentEvent.faculty, currentEvent.room].filter(Boolean).join(' · ')}</T>
                  )}
                  {!!currentEvent && (
                    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginTop: 20 }}>
                      <T display size={60} style={{ ...S.num, lineHeight: 62 }}>{countdownBig}</T>
                      <T size={14} color={C.muted} style={{ marginBottom: 10 }}>{countdownUnit}</T>
                    </View>
                  )}
                  <View style={{ marginTop: currentEvent ? 16 : 20 }}>
                    <DaySegments events={teaching} now={now} height={12} />
                  </View>
                  {!!after && <T size={13} color={C.muted} style={{ marginTop: 12 }}>Next · {after.subject} at {formatTime(after.start)}</T>}
                </Glass>

                <SectionTitle detail={teaching.length ? `${done.filter(isClass).length} of ${teaching.length} done` : undefined}>Today</SectionTitle>
                {todayEvents.length ? (
                  <DayTimeline events={todayEvents} now={now} activeId={active?.id} />
                ) : (
                  <Glass style={{ padding: 18, marginBottom: 8 }}>
                    <T bold size={15}>No classes today</T>
                    <T color={C.muted} size={13} style={{ marginTop: 6 }}>The rest of the week is one tap away.</T>
                  </Glass>
                )}
                <View style={{ marginTop: 12 }}>
                  <Button secondary icon="calendar" label="View full week" onPress={() => openWeek()} />
                </View>
                {!preview && status.enabled && (!status.notifications || !status.exact) && (
                  <Press accessibilityLabel="Finish notification setup" onPress={() => setPage('settings')} style={[glassStyle(C, 18), { marginTop: 12, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
                    <Icon name="bell" size={18} color={C.notice} />
                    <T size={13} style={{ flex: 1 }}>Allow class alerts so the current class shows in your notifications</T>
                    <Icon name="chevron-right" size={18} color={C.muted} />
                  </Press>
                )}
              </>
            ) : (
              <>
                <Glass strong style={{ padding: 20, marginTop: 24 }}>
                  <DaySegments events={demoWeek(monday(new Date(now))).events.filter(event => event.date === monday(new Date(now))).filter(isClass)} height={6} />
                  <T display size={22} style={{ marginTop: 20 }}>Add your timetable</T>
                  <T size={14} color={C.muted} style={{ marginTop: 8, lineHeight: 21 }}>A photo, screenshot or PDF. ClassNow reads it, then you check each day before saving.</T>
                  <View style={{ height: 20 }} />
                  <Button label="Import timetable" icon="image" onPress={openGallery} />
                  <View style={{ height: 8 }} />
                  <Button secondary label="Enter it manually" icon="edit-3" onPress={manual} />
                </Glass>
                <View style={{ marginTop: 8 }}>
                  <Button quiet label="See a sample week" onPress={() => setPreview(true)} />
                </View>
              </>
            )}
          </FadeIn>
        )}

        {page === 'week' && current && (
          <FadeIn>
            {header(`Week ${current.week}`, `${shortDate(current.startDate)} – ${shortDate(shift(current.startDate, 6))}`)}
            <DayStrip week={current} selected={selected} today={today} now={now} onSelect={day => { setSelected(day); setAllDays(false); }} />
            <View style={[S.between, { marginBottom: 14 }]}>
              <T display size={20} style={{ flex: 1 }}>{allDays ? 'All seven days' : dayTitle(selected)}</T>
              <Press accessibilityLabel={allDays ? 'Show one day' : 'Show all days'} accessibilityState={{ selected: allDays }} onPress={() => setAllDays(!allDays)} style={[glassStyle(C, 16), { paddingVertical: 8, paddingHorizontal: 14 }]}>
                <T bold size={13} color={C.accent}>{allDays ? 'One day' : 'All days'}</T>
              </Press>
            </View>
            {(allDays ? Array.from({ length: 7 }, (_, i) => shift(current.startDate, i)) : [selected]).map(day => {
              const events = forDay(current, day);
              return (
                <View key={day} style={{ marginBottom: allDays ? 20 : 4 }}>
                  {allDays && <SectionTitle detail={`${events.filter(isClass).length} classes`}>{dayTitle(day)}</SectionTitle>}
                  {events.length ? (
                    <DayTimeline events={events} now={day === today ? now : undefined} activeId={day === today ? active?.id : undefined} />
                  ) : (
                    <Glass style={{ padding: 18, marginBottom: 8 }}><T bold size={15}>No classes</T><T color={C.muted} size={13} style={{ marginTop: 6 }}>Nothing is scheduled for this day.</T></Glass>
                  )}
                </View>
              );
            })}
            {!preview && <View style={{ marginTop: 12 }}><Button secondary icon="edit-3" label="Edit timetable" onPress={() => showDraft(current)} /></View>}
          </FadeIn>
        )}

        {page === 'review' && draft && (
          <FadeIn>
            {header('Review timetable', 'Check each day against the image before saving')}
            {uri && <ImportSource uri={uri} source={scan?.source} highlight={highlight} />}
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
              <View style={{ flex: 0.7 }}>
                <Field label="Week" value={weekInput} keyboardType="number-pad" onChangeText={value => { setWeekInput(value); setReviewed(false); }} />
              </View>
              <Field label="Monday · YYYY-MM-DD" value={startInput} autoCapitalize="none" onChangeText={value => { setStartInput(value); setReviewed(false); if (validDate(value)) setDraft(old => old ? redate(old, value) : old); }} />
            </View>
            {(() => {
              // Where the timetable came from is information, not a problem: keep it quiet.
              const info = warnings.filter(w => /^(Read by cloud|Sent from your laptop)/.test(w));
              const problems = warnings.filter(w => !info.includes(w));
              const reader = info.map(w => /^Read by cloud \((.+?)\)/.exec(w)?.[1]).find(Boolean);
              const source = [
                info.some(w => w.startsWith('Sent from your laptop')) && 'Sent from your laptop',
                reader && `read by ${reader}`,
              ].filter(Boolean).join(' · ');
              return <>
                {!!source && (
                  <View style={[S.row, { gap: 8, marginBottom: 12 }]}>
                    <Icon name="cloud" size={15} color={C.accent} />
                    <T size={13} color={C.muted}>{source.charAt(0).toUpperCase() + source.slice(1)}</T>
                  </View>
                )}
                {!!problems.length && (
                  <Glass style={{ padding: 16, marginBottom: 12, borderColor: rgba(C.notice, 0.18), borderTopColor: rgba(C.notice, 0.4) }}>
                    <View style={[S.row, { gap: 8 }]}>
                      <Icon name="alert-circle" size={16} color={C.notice} />
                      <T bold size={14} color={C.notice}>Check the scan</T>
                    </View>
                    {problems.map((warning, index) => <T key={index} size={13} color={C.muted} style={{ marginTop: 8, lineHeight: 19 }}>{warning}</T>)}
                  </Glass>
                )}
              </>;
            })()}
            <Glass strong style={{ padding: 16, marginBottom: 16 }}>
              <View style={S.between}>
                <T bold size={15}>{reviewed ? 'All days checked' : `${checkedDays.length} of 7 days checked`}</T>
                {pending.length + pendingRegions.length > 0 && <T bold size={13} color={C.notice} style={S.num}>{pending.length + pendingRegions.length} to fix</T>}
              </View>
              <View style={{ marginTop: 12 }}><GlassBar value={checkedDays.length / 7} height={12} /></View>
              <T size={13} color={C.muted} style={{ marginTop: 12, lineHeight: 19 }}>Compare each day with the image, fix anything marked, then confirm the day.</T>
            </Glass>
            {!!pendingRegions.length && <SectionTitle detail={`${pendingRegions.length} left`}>Text the scan couldn’t place</SectionTitle>}
            {pendingRegions.map(region => (
              <Glass key={region.regionId} style={{ padding: 14, marginBottom: 8 }}>
                <T bold size={15}>{region.text || 'Unread cell'}</T>
                <T size={12} color={C.muted} style={{ marginTop: 4 }}>{region.reason}</T>
                {cellText && JSON.stringify(highlight) === JSON.stringify(region.quad) && (
                  <T size={13} style={{ marginTop: 8 }}>Read again: {cellText}</T>
                )}
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                  <View style={{ flex: 1 }}><Button label="Place it" icon="plus" onPress={() => placeRegion(region)} /></View>
                  <View style={{ flex: 1 }}><Button secondary label="Not needed" onPress={() => setResolvedRegions(ids => [...ids, region.regionId])} /></View>
                </View>
                <View style={{ flexDirection: 'row', marginTop: 4 }}>
                  <View style={{ flex: 1 }}><Button quiet label="Show in image" onPress={() => { setHighlight(region.quad); setCellText(null); }} /></View>
                  <View style={{ flex: 1 }}><Button quiet label={readingCell ? 'Reading…' : 'Read again'} disabled={readingCell} onPress={() => { setHighlight(region.quad); void rereadCell(region.cellId); }} /></View>
                </View>
              </Glass>
            ))}
            <DayStrip
              week={draft}
              selected={shift(draft.startDate, draftDay)}
              today={today}
              checked={Array.from({ length: 7 }, (_, i) => shift(draft.startDate, i)).filter((_, i) => checkedDays.includes(i))}
              onSelect={day => setDraftDay(Array.from({ length: 7 }, (_, i) => shift(draft.startDate, i)).indexOf(day))}
            />
            <SectionTitle detail={`${forDay(draft, shift(draft.startDate, draftDay)).length} entries`}>{dayTitle(shift(draft.startDate, draftDay))}</SectionTitle>
            {forDay(draft, shift(draft.startDate, draftDay)).map(event => (
              <View key={event.id}>
                <EventRow event={event} flagged={pending.includes(event.id)} onPress={() => openEntry(event)} />
                {pending.includes(event.id) && (
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: -2, marginBottom: 12 }}>
                    <View style={{ flex: 1 }}><Button secondary label="Fix it" icon="edit-3" onPress={() => openEntry(event)} /></View>
                    <View style={{ flex: 1 }}><Button secondary label="It’s right" icon="check" onPress={() => setPending(ids => ids.filter(id => id !== event.id))} /></View>
                  </View>
                )}
              </View>
            ))}
            {!forDay(draft, shift(draft.startDate, draftDay)).length && (
              <Glass style={{ padding: 18, marginBottom: 8 }}><T bold size={15}>No entries</T><T color={C.muted} size={13} style={{ marginTop: 6 }}>Leave it empty if there are no classes, or add one.</T></Glass>
            )}
            <Button quiet label="Add an entry to this day" icon="plus" onPress={makeEvent} />
            <View style={{ height: 8 }} />
            {(() => {
              const dayEvents = forDay(draft, shift(draft.startDate, draftDay));
              const dayFlags = dayEvents.filter(event => pending.includes(event.id)).length;
              const dayChecked = checkedDays.includes(draftDay);
              const nextOpen = [1, 2, 3, 4, 5, 6, 7].map(step => (draftDay + step) % 7).find(day => !checkedDays.includes(day) && day !== draftDay);
              if (reviewed) return <Button label="Save timetable" icon="check" onPress={save} disabled={busy} />;
              if (dayChecked) return <Button secondary label="Uncheck this day" onPress={() => setCheckedDays(days => days.filter(day => day !== draftDay))} />;
              return (
                <Button
                  label={dayFlags ? `Fix ${dayFlags} marked ${dayFlags === 1 ? 'entry' : 'entries'} first` : nextOpen === undefined ? 'This day is right' : 'This day is right · next day'}
                  icon="check"
                  disabled={dayFlags > 0}
                  onPress={() => {
                    setCheckedDays(days => [...days, draftDay]);
                    if (nextOpen !== undefined) setDraftDay(nextOpen);
                  }}
                />
              );
            })()}
          </FadeIn>
        )}

        {page === 'settings' && (
          <FadeIn>
            {header('Settings')}
            <SectionTitle>Appearance</SectionTitle>
            <Segmented options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }]} value={theme} onChange={mode => void onThemeChange(mode)} />

            <SectionTitle style={{ marginTop: 28 }}>Class alerts</SectionTitle>
            <NotificationPreview
              title={sampleEvent?.subject ?? 'Data Structures'}
              body={[sampleEvent?.faculty || 'Biplove Sir', sampleEvent ? `until ${formatTime(sampleEvent.end)}` : 'until 11:30 AM'].filter(Boolean).join(' · ')}
              ends={sampleEvent ? remaining(stamp(sampleEvent.date, sampleEvent.end) - stamp(sampleEvent.date, sampleEvent.start)) : '2h 0m'}
              next={sampleAfter ? `Next · ${sampleAfter.subject} at ${formatTime(sampleAfter.start)}` : undefined}
            />
            <T size={12} color={C.dim} style={{ marginTop: 8, marginBottom: 12 }}>A silent card stays in your notifications while a class is on, counting down to the end.</T>
            <Glass style={{ padding: 16, gap: 18 }}>
              {settingRow('Show the current class', status.enabled ? 'On' : 'Off', <Switch value={status.enabled} onChange={toggleNotifications} label="Show the current class" />)}
              {settingRow(
                'Notification access',
                status.notifications ? 'Allowed' : 'Not allowed yet',
                <Press accessibilityLabel={status.notifications ? 'Open notification settings' : 'Allow notifications'} onPress={askNotifications} style={[glassStyle(C, 14, true), { paddingVertical: 8, paddingHorizontal: 12 }]}>
                  <T bold size={13} color={C.accent}>{status.notifications ? 'Open' : 'Allow'}</T>
                </Press>,
                status.notifications ? C.green : C.notice,
              )}
              {settingRow(
                'Exact timing',
                status.exact ? 'Allowed' : 'Needed on Android 14 and later for on-time updates',
                <Press accessibilityLabel="Manage exact alarms" onPress={() => { try { engine().openExactAlarmSettings(); } catch (error) { Alert.alert('Exact alarms', message(error)); } }} style={[glassStyle(C, 14, true), { paddingVertical: 8, paddingHorizontal: 12 }]}>
                  <T bold size={13} color={C.accent}>Manage</T>
                </Press>,
                status.exact ? C.green : C.muted,
              )}
              <T color={C.dim} size={12} style={{ lineHeight: 17 }}>Battery saver can delay updates. You can change this in Android settings.</T>
            </Glass>

            <SectionTitle style={{ marginTop: 28 }}>Timetable</SectionTitle>
            <View style={{ gap: 8 }}>
              <Button secondary icon="upload" label="Import timetable" onPress={openGallery} />
              {week && <Button secondary icon="edit-3" label="Edit saved timetable" onPress={() => showDraft(week)} />}
              {week && <Button quiet tone={C.danger} label="Clear saved timetable" onPress={() => Alert.alert('Clear timetable?', 'Scheduled class reminders will be cancelled.', [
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
              ])} />}
            </View>

            <SectionTitle style={{ marginTop: 28 }}>Reading timetables</SectionTitle>
            <Glass style={{ padding: 16, gap: 18 }}>
              {settingRow('On-device reading', 'Built into the app. Used when cloud reading is off or unavailable.', <Icon name="check" size={18} color={C.green} />)}
              {settingRow(
                'Cloud reading',
                cloudConfigured()
                  ? 'Reads each import with Gemini, OpenRouter or Groq, then falls back to the phone. Images leave the phone only when this is on.'
                  : 'Not set up in this build, so photos never leave your phone.',
                <Switch value={cloudOn && cloudConfigured()} onChange={toggleCloud} disabled={!cloudConfigured()} label="Cloud reading" />,
              )}
            </Glass>
            {linkAvailable() && !!code && <>
              <SectionTitle style={{ marginTop: 28 }}>Use on a laptop</SectionTitle>
              <Glass style={{ padding: 16 }}>
                <T size={13} color={C.muted} style={{ lineHeight: 19 }}>Open {WEBSITE_URL.replace('https://', '')} and enter this code once. That browser stays linked; timetables you send there open here.</T>
                <View style={{ marginTop: 14, paddingVertical: 16, borderRadius: 16, backgroundColor: C.raised, alignItems: 'center' }}>
                  <T bold size={24} selectable style={{ letterSpacing: 2, ...S.num }}>{formatCode(code)}</T>
                </View>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 12, alignItems: 'center' }}>
                  <View style={{ flex: 1 }}><Button secondary icon="share" label="Share link" onPress={() => void Share.share({ message: `ClassNow on a laptop: ${WEBSITE_URL}
Code: ${formatCode(code)}` })} /></View>
                  <View style={{ flex: 1 }}><Button quiet label="New code" onPress={() => Alert.alert('Make a new code?', 'Browsers linked with the current code will stop sending timetables here.', [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'New code', style: 'destructive', onPress: () => void resetLink().then(setCode).catch(error => Alert.alert('Could not reset', message(error))) },
                  ])} /></View>
                </View>
              </Glass>
            </>}
            <Updates />
            <T color={C.dim} size={12} style={{ marginTop: 24, lineHeight: 18 }}>Your timetable is stored on this phone. No account.</T>
          </FadeIn>
        )}
      </ScrollView>

      <Processing
        active={busy}
        done={doneRef.current}
        label={page === 'review' ? 'Saving timetable' : cloudBusy ? 'Reading in the cloud' : 'Reading your timetable'}
        detail={page === 'review'
          ? 'Scheduling class alerts for the week.'
          : cloudBusy
            ? 'A resized copy of this photo is being read online because cloud reading is on.'
            : 'On this phone. Nothing is uploaded.'}
      />

      <Modal visible={importSheet} animationType="slide" onRequestClose={() => setImportSheet(false)} transparent statusBarTranslucent>
        <Pressable style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: C.scrim }} onPress={() => setImportSheet(false)}>
          <Pressable style={{ backgroundColor: C.sheet, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingTop: 10, paddingBottom: 32 }}>
            <View style={{ alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: C.line, marginBottom: 16 }} />
            <T display size={22} style={{ marginBottom: 4 }}>Import timetable</T>
            <T size={13} color={C.muted} style={{ marginBottom: 16 }}>A photo, a screenshot or the PDF your college sends.</T>
            {([
              ['image', 'Photo or screenshot', 'From your gallery', 'library'],
              ['file-text', 'PDF file', 'First page is read', 'pdf'],
              ['camera', 'Take a photo', 'Fit the whole table in the frame', 'camera'],
            ] as const).map(([icon, title, detail, from]) => (
              <Press key={from} onPress={() => void importImage(from)} accessibilityRole="button" style={[S.row, { gap: 14, padding: 14, borderRadius: 18, backgroundColor: C.surface, marginBottom: 8 }]}>
                <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: C.raised, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={icon} size={19} color={C.text} />
                </View>
                <View style={{ flex: 1 }}>
                  <T bold size={15}>{title}</T>
                  <T size={12} color={C.muted} style={{ marginTop: 2 }}>{detail}</T>
                </View>
                <Icon name="chevron-right" size={18} color={C.dim} />
              </Press>
            ))}
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={!!edit} animationType="slide" onRequestClose={() => setEdit(null)} transparent statusBarTranslucent>
        <KeyboardAvoidingView style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: C.scrim }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={{ backgroundColor: C.sheet, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingBottom: 20, paddingTop: 10, maxHeight: '92%', borderWidth: StyleSheet.hairlineWidth * 2, borderColor: C.border, borderTopColor: C.edgeTop }}>
            <View style={{ alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: C.line, marginBottom: 12 }} />
            {edit && <ScrollView keyboardShouldPersistTaps="handled">
              <View style={[S.between, { marginBottom: 16 }]}>
                <T display size={22}>{placing ? 'Place entry' : 'Edit entry'}</T>
                <IconButton name="x" label="Close editor" onPress={() => setEdit(null)} />
              </View>
              {!editItem && placing && uri && <ImportSource uri={uri} source={scan?.source} highlight={highlight} compact />}
              {editItem && uri && <>
                <ImportSource uri={uri} source={scan?.source} highlight={editItem.quad} compact />
                {editItem.warnings.map(warning => <T key={warning} size={13} color={C.notice} style={{ marginBottom: 8 }}>{warning}</T>)}
                <View style={{ gap: 8 }}>
                  {editItem.suggestions.subject && editItem.suggestions.subject !== edit.subject && <Button
                    secondary label={`Use “${editItem.suggestions.subject}”`}
                    onPress={() => setEdit({ ...edit, subject: editItem.suggestions.subject! })}
                  />}
                  {editItem.suggestions.faculty && editItem.suggestions.faculty !== edit.faculty && <Button
                    secondary label={`Use “${editItem.suggestions.faculty}”`}
                    onPress={() => setEdit({ ...edit, faculty: editItem.suggestions.faculty! })}
                  />}
                  <Button quiet label={readingCell ? 'Reading the cell again…' : 'Read the source cell again'} disabled={readingCell} onPress={() => void rereadCell(editItem.cellId)} />
                </View>
                {cellText && <T size={13} style={{ marginVertical: 8 }}>{cellText}</T>}
                <View style={{ height: 12 }} />
              </>}
              <View style={{ gap: 12 }}>
                <Field label="Subject" value={edit.subject} onChangeText={value => setEdit({ ...edit, subject: value })} />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Field label="Faculty" placeholder="Optional" value={edit.faculty} onChangeText={value => setEdit({ ...edit, faculty: value })} />
                  <Field label="Room" placeholder="Optional" value={edit.room ?? ''} onChangeText={value => setEdit({ ...edit, room: value })} />
                </View>
                <Field label="Date · YYYY-MM-DD" value={edit.date} onChangeText={value => setEdit({ ...edit, date: value })} />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TimeField key={`s-${edit.id}`} label="Start" value={edit.start} onChange={value => setEdit(old => old && { ...old, start: value })} />
                  <TimeField key={`e-${edit.id}`} label="End" value={edit.end} onChange={value => setEdit(old => old && { ...old, end: value })} />
                </View>
              </View>
              <T color={C.muted} size={12} bold style={{ marginTop: 16, marginBottom: 8 }}>Type</T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 20 }}>
                {KINDS.map(kind => (
                  <Press key={kind} accessibilityState={{ selected: edit.type === kind }} accessibilityLabel={kind.toLowerCase()} onPress={() => setEdit({ ...edit, type: kind })} scaleTo={0.94} style={[glassStyle(C, 14), { paddingHorizontal: 12, paddingVertical: 8 }, edit.type === kind && { backgroundColor: C.accentSurface, borderColor: rgba(C.accent, 0.4), borderTopColor: rgba(C.accent, 0.6) }]}>
                    <T bold size={13} color={edit.type === kind ? C.accent : C.muted}>{kind[0] + kind.slice(1).toLowerCase()}</T>
                  </Press>
                ))}
              </View>
              <Button label={pending.includes(edit.id) ? 'Confirm entry' : placing ? 'Add to timetable' : 'Apply changes'} icon="check" onPress={applyEdit} />
              <Button quiet tone={C.danger} label="Delete entry" onPress={() => { setDraft(old => old ? { ...old, events: old.events.filter(event => event.id !== edit.id) } : old); setPending(ids => ids.filter(id => id !== edit.id)); uncheckDate(edit.date); setEdit(null); }} />
            </ScrollView>}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

/** A time typed as "9:30 AM"; the stored value stays 24-hour "09:30". */
function TimeField({ label, value, onChange }: { label: string; value: string; onChange: (hhmm: string) => void }) {
  const [text, setText] = useState(() => to12(value));
  const C = usePalette();
  const valid = from12(text) !== null;
  return (
    <View style={{ flex: 1 }}>
      <Field label={label} placeholder="9:30 AM" value={text} autoCapitalize="characters" onChangeText={next => { setText(next); const parsed = from12(next); if (parsed) onChange(parsed); }} />
      {!valid && !!text && <T size={12} color={C.danger} style={{ marginTop: -6, marginBottom: 8 }}>Use a time like 9:30 AM</T>}
    </View>
  );
}
