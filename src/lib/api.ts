import { supabase } from './supabase';

export const TASK_KEYS = ['workout_1', 'outdoor_workout', 'diet', 'water', 'reading', 'photo'] as const;
export type TaskKey = typeof TASK_KEYS[number];

export type Member = {
  user_id: string;
  display_name: string;
  status: string;
  is_me: boolean;
  tasks: Record<string, boolean>;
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

export async function createChallenge(startDate: string): Promise<ChallengeState> {
  const { data, error } = await supabase.rpc('create_challenge', { p_start_date: startDate });
  if (error) throw error;
  return data as ChallengeState;
}

export async function joinChallenge(code: string): Promise<ChallengeState> {
  const { data, error } = await supabase.rpc('join_challenge', { p_code: code });
  if (error) throw error;
  return data as ChallengeState;
}

export async function setTask(challengeId: string, key: string, done: boolean): Promise<ChallengeState> {
  const { data, error } = await supabase.rpc('set_task', {
    p_challenge_id: challengeId, p_task_key: key, p_done: done,
  });
  if (error) throw error;
  return data as ChallengeState;
}

export async function loadState(challengeId: string): Promise<ChallengeState> {
  const { data, error } = await supabase.rpc('challenge_state', { p_challenge_id: challengeId });
  if (error) throw error;
  return data as ChallengeState;
}
