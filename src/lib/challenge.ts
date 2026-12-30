import { supabase } from './supabase';

export const TASKS = [
  { key: 'workout_1', title: 'Workout 1', detail: '45 minutes minimum' },
  { key: 'outdoor_workout', title: 'Outdoor workout', detail: '45 minutes outdoors' },
  { key: 'diet', title: 'Follow your diet', detail: 'No cheat meals or alcohol' },
  { key: 'water', title: 'Drink water', detail: 'Follow the challenge water rule safely' },
  { key: 'reading', title: 'Read 10 pages', detail: 'Non-fiction / personal development' },
  { key: 'photo', title: 'Progress photo', detail: 'One private photo each day' },
] as const;

export async function getOrCreateProfile(displayName: string) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('يجب تسجيل الدخول أولاً');
  const { error } = await supabase.from('profiles').upsert({ id: user.id, display_name: displayName }, { onConflict: 'id' });
  if (error) throw error;
}

export async function createChallenge(title: string, startDate = '2027-01-01') {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('يجب تسجيل الدخول أولاً');
  const { data, error } = await supabase.from('challenges').insert({ title, start_date: startDate, created_by: user.id }).select().single();
  if (error) throw error;
  const { error: memberError } = await supabase.from('challenge_members').insert({ challenge_id: data.id, user_id: user.id });
  if (memberError) throw memberError;
  return data;
}

export async function loadChallenge(challengeId: string) {
  const { data, error } = await supabase.from('challenge_members').select('user_id, status, profiles(display_name)').eq('challenge_id', challengeId);
  if (error) throw error;
  return data;
}

export async function saveTask(challengeId: string, day: number, taskKey: string, done: boolean) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('يجب تسجيل الدخول أولاً');
  const { data: challenge, error: challengeError } = await supabase.from('challenges').select('start_date').eq('id', challengeId).single();
  if (challengeError) throw challengeError;
  const [year, month, date] = challenge.start_date.split('-').map(Number);
  const logDate = new Date(Date.UTC(year, month - 1, date + day - 1)).toISOString().slice(0, 10);
  const { data: log, error: logError } = await supabase.from('daily_logs').upsert({
    challenge_id: challengeId, user_id: user.id, challenge_day: day, log_date: logDate,
  }, { onConflict: 'challenge_id,user_id,challenge_day' }).select().single();
  if (logError) throw logError;
  const { error } = await supabase.from('daily_tasks').upsert({ log_id: log.id, task_key: taskKey, is_completed: done, completed_at: done ? new Date().toISOString() : null }, { onConflict: 'log_id,task_key' });
  if (error) throw error;
}

export function subscribeToChallenge(challengeId: string, onChange: () => void) {
  return supabase.channel(`challenge-${challengeId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'daily_tasks' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'daily_logs', filter: `challenge_id=eq.${challengeId}` }, onChange)
    .subscribe();
}
