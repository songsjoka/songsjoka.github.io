import { supabase } from './supabase';

export const TASK_KEYS = ['workout_1', 'outdoor_workout', 'diet', 'water', 'reading', 'photo'] as const;
export type TaskKey = typeof TASK_KEYS[number];

export type Member = {
  user_id: string;
  display_name: string;
  status: string;
  is_me: boolean;
  tasks: Record<string, boolean>;
  water_cups: number;
  weight_kg: number | null;
  notes: string | null;
  photo_path: string | null;
};

export type ChallengeState = {
  id: string;
  title: string;
  start_date: string;
  today: string;
  day: number;
  duration: number;
  invite_code: string | null;
  members: Member[];
};

export async function signUp(email: string, password: string) {
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) throw error;
  if (!data.session) throw new Error('check your email to confirm the account');
}

export async function signIn(email: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

export async function myChallenge(): Promise<ChallengeState | null> {
  const { data, error } = await supabase.rpc('my_challenge');
  if (error) throw error;
  return (data as ChallengeState) ?? null;
}

// The database speaks English. Anything a person can actually trigger gets a
// plain Arabic line instead of the raw server text.
const SERVER_AR: Record<string, string> = {
  'start date is in the past': 'تاريخ البداية لازم يكون النهاردة أو بعد كده.',
  'start date is too far away': 'تاريخ البداية بعيد أوي، أقصى حاجة ٣٠ يوم.',
  'challenge is full': 'التحدي كامل بعضوين خلاص.',
  'code not found': 'كود الدعوة مش صح.',
  'no code': 'اكتب كود الدعوة الأول.',
};

function arError(e: any): never {
  const msg = String(e?.message || '');
  const hit = Object.keys(SERVER_AR).find((k) => msg.includes(k));
  throw new Error(hit ? SERVER_AR[hit] : (msg || 'حصل خطأ'));
}

export async function createChallenge(startDate: string): Promise<ChallengeState> {
  const { data, error } = await supabase.rpc('create_challenge', { p_start_date: startDate });
  if (error) arError(error);
  return data as ChallengeState;
}

export async function joinChallenge(code: string): Promise<ChallengeState> {
  const { data, error } = await supabase.rpc('join_challenge', { p_code: code });
  if (error) arError(error);
  return data as ChallengeState;
}

export async function setTask(challengeId: string, key: string, done: boolean): Promise<ChallengeState> {
  const { data, error } = await supabase.rpc('set_task', {
    p_challenge_id: challengeId, p_task_key: key, p_done: done,
  });
  if (error) throw error;
  return data as ChallengeState;
}

export async function setWater(challengeId: string, cups: number): Promise<ChallengeState> {
  const { data, error } = await supabase.rpc('set_water', { p_challenge_id: challengeId, p_cups: cups });
  if (error) throw error;
  return data as ChallengeState;
}

export async function setMeasurements(
  challengeId: string, weight: number | null, notes: string | null
): Promise<ChallengeState> {
  const { data, error } = await supabase.rpc('set_measurements', {
    p_challenge_id: challengeId, p_weight: weight, p_notes: notes,
  });
  if (error) throw error;
  return data as ChallengeState;
}

export async function setPhoto(challengeId: string, path: string | null): Promise<ChallengeState> {
  const { data, error } = await supabase.rpc('set_photo', { p_challenge_id: challengeId, p_path: path });
  if (error) throw error;
  return data as ChallengeState;
}

export async function setDisplayName(name: string): Promise<void> {
  const { error } = await supabase.rpc('set_display_name', { p_name: name });
  if (error) throw error;
}

export async function loadState(challengeId: string): Promise<ChallengeState> {
  const { data, error } = await supabase.rpc('challenge_state', { p_challenge_id: challengeId });
  if (error) throw error;
  return data as ChallengeState;
}

/** Uploads into the caller's own folder; the bucket is private and RLS-enforced. */
export async function uploadPhoto(userId: string, challengeId: string, blob: Blob): Promise<string> {
  const stamp = new Date().toISOString().slice(0, 10);
  const path = `${userId}/${challengeId}/${stamp}-${Date.now()}.jpg`;
  const { error } = await supabase.storage
    .from('progress-photos')
    .upload(path, blob, { contentType: 'image/jpeg', upsert: true });
  if (error) throw error;
  return path;
}

/** Short-lived link for a private photo; the duo RLS policy is what lets a partner read it. */
export async function signedPhotoUrl(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  const { data, error } = await supabase.storage.from('progress-photos').createSignedUrl(path, 3600);
  if (error) return null;
  return data?.signedUrl ?? null;
}

// ---------- body data (private to the owner) ----------

export type BodyEntry = {
  measured_on: string;
  weight_kg: number | null;
  height_cm: number | null;
  chest_cm: number | null;
  waist_cm: number | null;
  hips_cm: number | null;
  arm_cm: number | null;
  thigh_cm: number | null;
};

export type BodyState = { today: string; current: BodyEntry | null; history: BodyEntry[] };

export type BodyInput = {
  weight: number | null;
  height: number | null;
  chest: number | null;
  waist: number | null;
  hips: number | null;
  arm: number | null;
  thigh: number | null;
};

export async function bodyMetrics(): Promise<BodyState> {
  const { data, error } = await supabase.rpc('body_metrics_state');
  if (error) throw error;
  return data as BodyState;
}

export async function saveBodyMetrics(input: BodyInput): Promise<BodyState> {
  const { data, error } = await supabase.rpc('save_body_metrics', {
    p_weight: input.weight, p_height: input.height, p_chest: input.chest,
    p_waist: input.waist, p_hips: input.hips, p_arm: input.arm, p_thigh: input.thigh,
  });
  if (error) throw error;
  return data as BodyState;
}

// ---------- AI coach (key stays on the server) ----------

export type CoachResult = { ok: true; reply: string } | { ok: false; code: string };

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_resolve, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

export async function askCoach(message: string): Promise<CoachResult> {
  try {
    const { data, error } = await withTimeout(
      supabase.functions.invoke('coach', { body: { message } }),
      30000
    );
    if (error) {
      const status = (error as any)?.context?.status;
      // The body says which kind of refusal it was: our own cap, a missing key,
      // or Google telling us its service is busy.
      let code = '';
      try {
        const body = await (error as any)?.context?.json?.();
        code = typeof body?.error === 'string' ? body.error : '';
      } catch { /* body not readable: fall back to the status */ }
      if (code === 'busy') return { ok: false, code: 'busy' };
      if (code === 'nokey') return { ok: false, code: 'nokey' };
      if (code === 'rate') return { ok: false, code: 'rate' };
      if (status === 429) return { ok: false, code: 'rate' };
      if (status === 503) return { ok: false, code: 'nokey' };
      if (status === 401) return { ok: false, code: 'auth' };
      return { ok: false, code: 'server' };
    }
    const reply = (data as any)?.reply;
    if (typeof reply === 'string' && reply.trim()) return { ok: true, reply: reply.trim() };
    const code = (data as any)?.error;
    return { ok: false, code: typeof code === 'string' ? code : 'server' };
  } catch (e: any) {
    return { ok: false, code: String(e?.message || '') === 'timeout' ? 'timeout' : 'network' };
  }
}
