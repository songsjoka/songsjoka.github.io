import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, AppState, Platform, SafeAreaView, ScrollView,
  StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { isSupabaseConfigured, supabase } from './src/lib/supabase';
import {
  ChallengeState, TASK_KEYS, createChallenge, joinChallenge, loadState,
  setTask, signIn, signOut, signUp, myChallenge,
} from './src/lib/api';

const RED = '#E32636';
type Lang = 'ar' | 'en';

const copy = {
  ar: {
    login: 'تسجيل الدخول', signup: 'حساب جديد', email: 'الإيميل', password: 'كلمة السر',
    noAccount: 'مفيش حساب؟ اضغط «حساب جديد». ولو نسيت كلمة السر، اعمل حساب جديد وانضم بكود الدعوة.',
    welcome: 'أهلاً بيك', day: 'اليوم', of: 'من', me: 'أنا', partner: 'شريكي',
    waiting: 'مستني شريكك ينضم. ابعتله الكود ده:',
    inviteCode: 'كود الدعوة', copyCode: 'انسخ الكود', copied: 'اتنسخ',
    startTitle: 'ابدأ تحدٍ', startDate: 'تاريخ البداية (سنة-شهر-يوم)',
    start: 'ابدأ النهاردة', joinTitle: 'عندك كود دعوة؟', join: 'انضم',
    refresh: 'تحديث', logout: 'تسجيل الخروج', tasks: 'مهام النهاردة',
    notStarted: 'التحدي لسه ما بدأش', finished: 'التحدي خلص',
    connectTitle: 'اربط قاعدة البيانات أولاً',
    connectBody: 'انسخ .env.example إلى .env وأضف رابط Supabase ومفتاح Publishable، ثم أعد البناء.',
    tagline: 'لا أعذار. النتائج فقط.', error: 'حدث خطأ', working: 'لحظة...',
    done: 'خلصت', partnerDay: 'مهام شريكك', nobody: 'لسه محدش انضم',
    tasks_: {
      workout_1: ['التمرين الأول', '45 دقيقة على الأقل'],
      outdoor_workout: ['التمرين خارج المنزل', '45 دقيقة في الهواء الطلق'],
      diet: ['الالتزام بالنظام الغذائي', 'بدون وجبات مفتوحة'],
      water: ['شرب المياه', 'التزم بقاعدة المياه مع مراعاة سلامتك'],
      reading: ['قراءة 10 صفحات', 'كتاب غير روائي أو تطوير ذات'],
      photo: ['صورة التقدم اليومية', 'صورة خاصة واحدة كل يوم'],
    } as Record<string, [string, string]>,
  },
  en: {
    login: 'Sign in', signup: 'Create account', email: 'Email', password: 'Password',
    noAccount: 'No account? Tap Create account. If you forget your password, make a new account and rejoin with the invite code.',
    welcome: 'Welcome', day: 'DAY', of: 'OF', me: 'Me', partner: 'Partner',
    waiting: 'Waiting for your partner. Send them this code:',
    inviteCode: 'Invite code', copyCode: 'Copy code', copied: 'Copied',
    startTitle: 'Start a challenge', startDate: 'Start date (YYYY-MM-DD)',
    start: 'Start today', joinTitle: 'Have an invite code?', join: 'Join',
    refresh: 'Refresh', logout: 'Sign out', tasks: "Today's tasks",
    notStarted: 'The challenge has not started yet', finished: 'The challenge is over',
    connectTitle: 'Connect your database first',
    connectBody: 'Copy .env.example to .env, add your Supabase URL and publishable key, then rebuild.',
    tagline: 'NO EXCUSES. JUST RESULTS.', error: 'Something went wrong', working: 'Working...',
    done: 'done', partnerDay: "Partner's tasks", nobody: 'Nobody has joined yet',
    tasks_: {
      workout_1: ['Workout 1', 'At least 45 minutes'],
      outdoor_workout: ['Outdoor workout', '45 minutes outdoors'],
      diet: ['Follow your diet', 'No cheat meals'],
      water: ['Drink water', 'Follow the water rule safely'],
      reading: ['Read 10 pages', 'Non-fiction / personal development'],
      photo: ['Daily progress photo', 'One private photo each day'],
    } as Record<string, [string, string]>,
  },
};

function todayISO() {
  const d = new Date();
  const m = `${d.getMonth() + 1}`.padStart(2, '0');
  const day = `${d.getDate()}`.padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export default function App() {
  const [lang, setLang] = useState<Lang>('ar');
  const t = copy[lang];
  const rtl = lang === 'ar';
  const align = rtl ? 'right' : 'left';

  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<any>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [startDate, setStartDate] = useState(todayISO());
  const [code, setCode] = useState('');
  const [state, setState] = useState<ChallengeState | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    try {
      const next = await myChallenge();
      setState(next);
    } catch (e: any) {
      setMessage(e?.message || t.error);
    }
  }, [t.error]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_e, current) => setSession(current));
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) { setState(null); return; }
    refresh();
  }, [session, refresh]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && session) refresh();
    });
    return () => sub.remove();
  }, [session, refresh]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true); setMessage('');
    try { await fn(); } catch (e: any) { setMessage(e?.message || t.error); }
    finally { setBusy(false); }
  };

  const doSignIn = () => act(async () => {
    await signIn(email.trim(), password);
  });
  const doSignUp = () => act(async () => {
    await signUp(email.trim(), password);
  });
  const doStart = () => act(async () => {
    const s = await createChallenge(startDate.trim() || todayISO());
    setState(s);
  });
  const doJoin = () => act(async () => {
    const s = await joinChallenge(code.trim());
    setState(s);
  });
  const toggle = (key: string, current: boolean) => {
    if (!state) return;
    setState({
      ...state,
      members: state.members.map(m => m.is_me
        ? { ...m, tasks: { ...m.tasks, [key]: !current } }
        : m),
    });
    act(async () => {
      const s = await setTask(state.id, key, !current);
      setState(s);
    });
  };
  const doCopy = async () => {
    if (!state?.invite_code) return;
    try {
      const nav: any = Platform.OS === 'web' ? (globalThis as any).navigator : null;
      if (nav?.clipboard?.writeText) { await nav.clipboard.writeText(state.invite_code); setMessage(t.copied); }
      else setMessage(state.invite_code);
    } catch { setMessage(state.invite_code); }
  };

  const header = (
    <View style={styles.topRow}>
      <Text style={styles.logo}>75 HARD <Text style={{ color: RED }}>DUO</Text></Text>
      <View style={styles.langSwitch}>
        <LangButton label="عربي" active={rtl} onPress={() => setLang('ar')} />
        <LangButton label="EN" active={!rtl} onPress={() => setLang('en')} />
      </View>
    </View>
  );

  const footer = (
    <>
      {busy && <ActivityIndicator color={RED} style={{ margin: 12 }} />}
      {!!message && <Text style={[styles.message, { textAlign: align }]}>{message}</Text>}
      <Text style={styles.foot}>{t.tagline}</Text>
    </>
  );

  if (!isSupabaseConfigured) {
    return (
      <SafeAreaView style={styles.center}>
        <StatusBar style="light" />
        {header}
        <Text style={[styles.title, { textAlign: 'center' }]}>{t.connectTitle}</Text>
        <Text style={[styles.muted, { textAlign: 'center' }]}>{t.connectBody}</Text>
      </SafeAreaView>
    );
  }

  if (!ready) {
    return <SafeAreaView style={styles.center}><StatusBar style="light" /><ActivityIndicator color={RED} /></SafeAreaView>;
  }

  const me = state?.members.find(m => m.is_me);
  const partner = state?.members.find(m => !m.is_me);
  const dayNo = state?.day ?? 0;
  const live = !!state && dayNo >= 1 && dayNo <= 75;

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.page}>
        {header}

        {!session && (
          <View style={styles.panel}>
            <Text style={[styles.title, { textAlign: align }]}>{t.login}</Text>
            <TextInput style={styles.input} value={email} onChangeText={setEmail}
              autoCapitalize="none" keyboardType="email-address" placeholder={t.email}
              placeholderTextColor="#777" textAlign="left" />
            <TextInput style={styles.input} value={password} onChangeText={setPassword}
              secureTextEntry placeholder={t.password} placeholderTextColor="#777" textAlign="left" />
            <Button label={t.login} onPress={doSignIn} />
            <Button label={t.signup} onPress={doSignUp} ghost />
            <Text style={[styles.muted, { textAlign: align }]}>{t.noAccount}</Text>
          </View>
        )}

        {!!session && !state && (
          <>
            <View style={styles.panel}>
              <Text style={[styles.title, { textAlign: align }]}>{t.startTitle}</Text>
              <TextInput style={styles.input} value={startDate} onChangeText={setStartDate}
                placeholder="YYYY-MM-DD" placeholderTextColor="#777" textAlign="left" />
              <Text style={[styles.muted, { textAlign: align }]}>{t.startDate}</Text>
              <Button label={t.start} onPress={doStart} />
            </View>
            <View style={styles.panel}>
              <Text style={[styles.title, { textAlign: align }]}>{t.joinTitle}</Text>
              <TextInput style={styles.input} value={code} onChangeText={setCode}
                autoCapitalize="characters" placeholder={t.inviteCode} placeholderTextColor="#777" textAlign="left" />
              <Button label={t.join} onPress={doJoin} ghost />
            </View>
            <Text style={[styles.muted, { textAlign: 'center' }]}>{session.user.email}</Text>
            <Button label={t.logout} onPress={() => act(async () => { await signOut(); })} ghost />
          </>
        )}

        {!!state && (
          <>
            <View style={styles.panel}>
              <Text style={[styles.dayLine, { textAlign: align }]}>
                {t.day} {Math.max(dayNo, 0)} {t.of} 75
              </Text>
              <Text style={[styles.muted, { textAlign: align }]}>
                {state.start_date}
              </Text>
              {dayNo < 1 && <Text style={[styles.warn, { textAlign: align }]}>{t.notStarted}</Text>}
              {dayNo > 75 && <Text style={[styles.warn, { textAlign: align }]}>{t.finished}</Text>}
            </View>

            <View style={styles.panel}>
              <Text style={[styles.title, { textAlign: align }]}>{t.tasks}</Text>
              {TASK_KEYS.map((key) => {
                const labels = t.tasks_[key] || [key, ''];
                const on = !!me?.tasks?.[key];
                return (
                  <TouchableOpacity key={key} style={[styles.task, rtl && styles.taskRtl]}
                    onPress={() => live && toggle(key, on)} disabled={!live}>
                    <View style={[styles.check, on && styles.checked]} />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.taskTitle, { textAlign: align }]}>{labels[0]}</Text>
                      <Text style={[styles.muted, { textAlign: align }]}>{labels[1]}</Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={styles.panel}>
              <Text style={[styles.title, { textAlign: align }]}>
                {t.partnerDay}{partner ? ` · ${partner.display_name}` : ''}
              </Text>
              {!partner && <Text style={[styles.muted, { textAlign: align }]}>{t.nobody}</Text>}
              {partner && TASK_KEYS.map((key) => {
                const labels = t.tasks_[key] || [key, ''];
                const on = !!partner.tasks?.[key];
                return (
                  <View key={key} style={[styles.task, rtl && styles.taskRtl]}>
                    <View style={[styles.check, on && styles.checked, styles.readonly]} />
                    <Text style={[styles.taskTitle, { flex: 1, textAlign: align }]}>{labels[0]}</Text>
                  </View>
                );
              })}
            </View>

            {!partner && !!state.invite_code && (
              <View style={styles.panel}>
                <Text style={[styles.muted, { textAlign: align }]}>{t.waiting}</Text>
                <Text style={styles.code}>{state.invite_code}</Text>
                <Button label={t.copyCode} onPress={doCopy} ghost />
              </View>
            )}

            <Button label={t.refresh} onPress={() => act(refresh)} ghost />
            <Button label={t.logout} onPress={() => act(async () => { await signOut(); setState(null); })} ghost />
          </>
        )}

        {footer}
      </ScrollView>
    </SafeAreaView>
  );
}

function LangButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity onPress={onPress} style={[styles.langButton, active && styles.langActive]}>
      <Text style={styles.langText}>{label}</Text>
    </TouchableOpacity>
  );
}

function Button({ label, onPress, ghost }: { label: string; onPress: () => void; ghost?: boolean }) {
  return (
    <TouchableOpacity style={[styles.button, ghost && styles.buttonGhost]} onPress={onPress}>
      <Text style={[styles.buttonText, ghost && styles.buttonGhostText]}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#101012' },
  page: { padding: 22, gap: 14 },
  center: { flex: 1, backgroundColor: '#101012', alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  logo: { fontSize: 25, fontWeight: '900', color: '#fff', letterSpacing: 1 },
  panel: { backgroundColor: '#1B1B20', borderRadius: 18, padding: 18, gap: 12, borderWidth: 1, borderColor: '#303037' },
  title: { fontSize: 19, fontWeight: '800', color: '#fff' },
  dayLine: { fontSize: 26, fontWeight: '900', color: '#fff', letterSpacing: 1 },
  muted: { fontSize: 12, color: '#aaa', lineHeight: 19 },
  warn: { fontSize: 13, color: '#ffb36b' },
  input: { backgroundColor: '#101012', borderRadius: 10, padding: 14, color: '#fff', borderWidth: 1, borderColor: '#393940' },
  button: { backgroundColor: RED, padding: 15, borderRadius: 11, alignItems: 'center' },
  buttonGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#48484f' },
  buttonText: { color: '#fff', fontWeight: '800' },
  buttonGhostText: { color: '#ddd' },
  task: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#2c2c33' },
  taskRtl: { flexDirection: 'row-reverse' },
  check: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: '#777' },
  checked: { backgroundColor: RED, borderColor: RED },
  readonly: { opacity: 0.85 },
  taskTitle: { color: '#fff', fontWeight: '700' },
  message: { color: '#ff8d96', fontSize: 13 },
  code: { color: '#fff', fontSize: 30, fontWeight: '900', letterSpacing: 6, textAlign: 'center' },
  foot: { color: '#666', fontSize: 10, textAlign: 'center', marginTop: 8, letterSpacing: 1 },
  langSwitch: { flexDirection: 'row', gap: 6 },
  langButton: { paddingVertical: 7, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: '#444' },
  langActive: { backgroundColor: RED, borderColor: RED },
  langText: { color: '#fff', fontWeight: '700', fontSize: 11 },
});
