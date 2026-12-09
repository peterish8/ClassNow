export type Kind = 'CLASS' | 'VIVA' | 'INTERVIEW' | 'EXAM' | 'LUNCH' | 'BREAK' | 'REVISION' | 'OFF' | 'OTHER';

export const KINDS: Kind[] = ['CLASS', 'VIVA', 'INTERVIEW', 'EXAM', 'LUNCH', 'BREAK', 'REVISION', 'OFF', 'OTHER'];

export type Event = {
  id: string;
  date: string;
  subject: string;
  faculty: string;
  start: string;
  end: string;
  type: Kind;
  subtitle?: string;
  room?: string;
};

export type Week = { week: number; startDate: string; events: Event[] };

export type ImportStatus = 'READY_FOR_REVIEW' | 'NEEDS_CORRECTION' | 'UNSUPPORTED_LAYOUT' | 'UNREADABLE_IMAGE';

export type Bounds = { left: number; top: number; right: number; bottom: number };

export type Quad = [number, number][];

export type FieldConfidence = {
  text: number;
  geometry: number;
  day: number;
  time: number;
  faculty: number | null;
  requiresReview: boolean;
};

export type ScanDay = {
  index: number;
  weekday: string | null;
  text: string;
  confidence: number;
  cellId: string;
  bounds: Bounds;
};

export type ScanTime = {
  index: number;
  text: string;
  confidence: number;
  cellId: string;
  bounds: Bounds;
};

export type ScanCell = {
  id: string;
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  role: string;
  text: string;
  confidence: number;
  geometryConfidence: number;
  bounds: Bounds;
  quad: Quad;
};

export type ScanRegion = {
  id: string;
  cellId: string;
  days: number[];
  timeFrom: number;
  timeTo: number;
  allDay: boolean;
  subjectText: string;
  subjectConfidence: number;
  facultyText: string;
  facultyConfidence: number | null;
  geometryConfidence: number;
  bounds: Bounds;
  confidence: FieldConfidence;
  warnings: string[];
};

/** Document produced by the native on-device pipeline. */
export type ScanDocument = {
  schemaVersion: number;
  status: ImportStatus;
  engine: string;
  modelVariant: string;
  orientation: 'days-as-columns' | 'days-as-rows' | string;
  passes: number;
  rescannedCells: number;
  source: {
    width: number;
    height: number;
    exifRotation: number;
    perspectiveCorrected: boolean;
    deskewDegrees: number;
  };
  quality: { score: number; sharpness: number; contrast: number; resolution: number; warnings: string[] };
  timings: { decodeMs: number; ocrMs: number; layoutMs: number; rescanMs: number; totalMs: number; coldStartMs: number };
  title: { text: string | null; confidence: number };
  days: ScanDay[];
  times: ScanTime[];
  cells: ScanCell[];
  regions: ScanRegion[];
  warnings: string[];
};

/** Everything the review screen needs about one extracted event. */
export type ReviewItem = {
  eventId: string;
  cellId: string;
  date: string;
  subject: string;
  faculty: string;
  room?: string;
  type: Kind;
  start: string;
  end: string;
  confidence: FieldConfidence;
  requiresReview: boolean;
  warnings: string[];
  /** Cell outline as fractions of the source image, for highlighting. */
  quad: Quad;
  suggestions: { subject?: string; faculty?: string };
};

export type UnresolvedRegion = {
  regionId: string;
  cellId: string;
  text: string;
  reason: string;
  quad: Quad;
};

export type ParsedDocument = {
  week: Week;
  warnings: string[];
  review: ReviewItem[];
  unresolved: UnresolvedRegion[];
  status: ImportStatus;
  engine: string;
  source: ScanDocument['source'];
  quality: ScanDocument['quality'];
  timings: ScanDocument['timings'];
  anchors: { startDate: string; weekNumber: number; days: ScanDay[]; times: ScanTime[] };
};
