import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Image, Platform, SafeAreaView, ScrollView, StyleSheet,
  Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { isSupabaseConfigured, supabase } from './src/lib/supabase';
import {
  ChallengeState, TASK_KEYS, createChallenge, joinChallenge, myChallenge, setDisplayName,
  setMeasurements, setPhoto, setTask, setWater, signIn, signOut, signUp, signedPhotoUrl, uploadPhoto,
} from './src/lib/api';
import { pickPhoto } from './src/lib/photo';
import { enableReminders, remindersEnabled } from './src/lib/reminders';

const RED = '#F04444';
const BG = '#090909';
const CARD = '#191919';
const LINE = '#2A2A2E';
const MUTED = '#A5A5A5';

const TASKS: Record<string, [string, string]> = {
  workout_1: ['تمرين ١', '٤٥ دقيقة في الجيم'],
  outdoor_workout: ['تمرين ٢ بالخارج', '٤٥ دقيقة في الهواء الطلق'],
  diet: ['اتباع النظام الغذائي', 'من غير وجبات مفتوحة'],
  water: ['شرب المياه حسب الهدف', 'التزم بقاعدة المياه مع مراعاة سلامتك'],
  reading: ['قراءة ١٠ صفحات', 'كتاب غير روائي أو تطوير ذات'],
  photo: ['صورة التقدم اليومية', 'صورة خاصة واحدة كل يوم'],
};

const WEEK: [string, string, string][] = [
  ['Push', 'صدر وكتف وترايسبس', 'جيم'],
  ['Cardio + Core', 'كارديو وبطن', 'بيت'],
  ['Pull', 'ظهر وبايسبس', 'جيم'],
  ['Bodyweight', 'قوة بوزن الجسم', 'بيت'],
  ['Legs', 'أرجل وسمانة', 'جيم'],
  ['Mobility', 'مرونة وكور', 'بيت'],
  ['Active Recovery', 'مشي وحركة خفيفة', 'بيت'],
];

const TABS = ['اليوم', 'التمارين', 'التقدم', 'المنافسة', 'المدرب', 'الإعدادات'];

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`;
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<any>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [state, setState] = useState<ChallengeState | null>(null);
  const [tab, setTab] = useState('اليوم');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [code, setCode] = useState('');
  const [startDate, setStartDate] = useState(todayISO());
  const [name, setName] = useState('');
  const [weight, setWeight] = useState('');
  const [notes, setNotes] = useState('');
  const [myPhoto, setMyPhoto] = useState<string | null>(null);
  const [partnerPhoto, setPartnerPhoto] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setState(await myChallenge());
    } catch (e: any) {
      setMessage(e?.message || 'حصل خطأ');
    }
  }, []);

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

  // live updates when the partner ticks, drinks or uploads
  useEffect(() => {
    if (!state?.id) return;
    let channel: any = null;
    try {
      channel = supabase
        .channel(`duo-${state.id}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'daily_logs' }, () => { refresh(); })
        .subscribe();
    } catch { /* realtime is a bonus, not a requirement */ }
    return () => { if (channel) supabase.removeChannel(channel); };
  }, [state?.id, refresh]);

  const me = state?.members.find((m) => m.is_me);
  const partner = state?.members.find((m) => !m.is_me);
  const dayNo = state?.day ?? 0;
  const live = !!state && dayNo >= 1 && dayNo <= 75;

  useEffect(() => {
    setWeight(me?.weight_kg != null ? String(me.weight_kg) : '');
    setNotes(me?.notes || '');
    setName(me?.display_name && me.display_name !== 'Player' ? me.display_name : '');
  }, [state?.id, state?.day]);

  useEffect(() => {
    let alive = true;
    signedPhotoUrl(me?.photo_path).then((u) => { if (alive) setMyPhoto(u); });
    return () => { alive = false; };
  }, [me?.photo_path]);

  useEffect(() => {
    let alive = true;
    signedPhotoUrl(partner?.photo_path).then((u) => { if (alive) setPartnerPhoto(u); });
    return () => { alive = false; };
  }, [partner?.photo_path]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true); setMessage('');
    try { await fn(); } catch (e: any) { setMessage(e?.message || 'حصل خطأ'); }
    finally { setBusy(false); }
  };

  const doAuth = (signup: boolean) => act(async () => {
    if (!email.trim() || password.length < 6) throw new Error('اكتب إيميل وكلمة سر ٦ حروف على الأقل');
    if (signup) await signUp(email.trim(), password);
    else await signIn(email.trim(), password);
  });

  const doStart = () => act(async () => { setState(await createChallenge(startDate.trim() || todayISO())); });
  const doJoin = () => act(async () => { setState(await joinChallenge(code.trim())); });

  const toggle = (key: string, on: boolean) => {
    if (!state) return;
    setState({ ...state, members: state.members.map((m) => (m.is_me ? { ...m, tasks: { ...m.tasks, [key]: !on } } : m)) });
    act(async () => { setState(await setTask(state.id, key, !on)); });
  };

  const addWater = (delta: number) => {
    if (!state || !me) return;
    const next = Math.max(0, Math.min(16, (me.water_cups || 0) + delta));
    act(async () => { setState(await setWater(state.id, next)); });
  };

  const saveBody = () => act(async () => {
    if (!state) return;
    const w = weight.trim() ? Number(weight.trim().replace(',', '.')) : null;
    if (w !== null && (!isFinite(w) || w < 20 || w > 400)) throw new Error('اكتب الوزن بالكيلو بشكل صحيح');
    setState(await setMeasurements(state.id, w, notes.trim() || null));
    setMessage('اتحفظ');
  });

  const addPhoto = async () => {
    if (!state || !session) return;
    setMessage('');
    let blob: Blob | null = null;
    try {
      blob = await pickPhoto();
    } catch (e: any) {
      setMessage(e?.message || 'تعذر فتح الصور');
      return;
    }
    if (!blob) return;
    setBusy(true);
    try {
      const path = await uploadPhoto(session.user.id, state.id, blob);
      setState(await setPhoto(state.id, path));
      setMessage('الصورة اترفعت ووصلت لصاحبك');
    } catch (e: any) {
      setMessage(e?.message || 'تعذر رفع الصورة');
    } finally {
      setBusy(false);
    }
  };

  const saveName = () => act(async () => {
    await setDisplayName(name.trim());
    await refresh();
    setMessage('الاسم اتحفظ');
  });

  const copyCode = async () => {
    if (!state?.invite_code) return;
    try {
      await (globalThis as any).navigator.clipboard.writeText(state.invite_code);
      setMessage('الكود اتنسخ');
    } catch {
      setMessage(`كود الدعوة: ${state.invite_code}`);
    }
  };

  const reminders = () => act(async () => { setMessage(await enableReminders()); });

  const header = (
    <View style={styles.topRow}>
      <Text style={styles.logo}>75 HARD <Text style={{ color: RED }}>DUO</Text></Text>
      {!!session && <Text style={styles.who}>{session.user.email}</Text>}
    </View>
  );

  if (!isSupabaseConfigured) {
    return (
      <SafeAreaView style={styles.center}>
        <StatusBar style="light" />
        <Text style={styles.logo}>75 HARD <Text style={{ color: RED }}>DUO</Text></Text>
        <Text style={styles.muted}>قاعدة البيانات مش متوصلة.</Text>
      </SafeAreaView>
    );
  }

  if (!ready) {
    return <SafeAreaView style={styles.center}><StatusBar style="light" /><ActivityIndicator color={RED} /></SafeAreaView>;
  }

  if (!session) {
    return (
      <SafeAreaView style={styles.safe}>
        <StatusBar style="light" />
        <ScrollView contentContainerStyle={styles.page}>
          {header}
          <Text style={styles.hero}>حسابك ومزامنتك</Text>
          <Text style={styles.muted}>
            كل واحد له حساب مستقل. بعد الدخول، اعمل تحدي وابعت كود الدعوة لصاحبك، وهتشوفوا تقدم بعض.
          </Text>
          <TextInput style={styles.input} value={email} onChangeText={setEmail} autoCapitalize="none"
            keyboardType="email-address" placeholder="الإيميل" placeholderTextColor="#777" />
          <TextInput style={styles.input} value={password} onChangeText={setPassword} secureTextEntry
            placeholder="كلمة السر (٦ حروف على الأقل)" placeholderTextColor="#777" />
          <Btn label="تسجيل الدخول" onPress={() => doAuth(false)} />
          <Btn label="حساب جديد" onPress={() => doAuth(true)} ghost />
          {busy && <ActivityIndicator color={RED} />}
          {!!message && <Text style={styles.message}>{message}</Text>}
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (!state) {
    return (
      <SafeAreaView style={styles.safe}>
        <StatusBar style="light" />
        <ScrollView contentContainerStyle={styles.page}>
          {header}
          <View style={styles.panel}>
            <Text style={styles.title}>ابدأ تحدٍ</Text>
            <TextInput style={styles.input} value={startDate} onChangeText={setStartDate} placeholder="YYYY-MM-DD" placeholderTextColor="#777" />
            <Btn label="ابدأ النهاردة" onPress={doStart} />
          </View>
          <View style={styles.panel}>
            <Text style={styles.title}>عندك كود دعوة؟</Text>
            <TextInput style={styles.input} value={code} onChangeText={setCode} autoCapitalize="characters" placeholder="كود الدعوة" placeholderTextColor="#777" />
            <Btn label="انضم" onPress={doJoin} ghost />
          </View>
          {busy && <ActivityIndicator color={RED} />}
          {!!message && <Text style={styles.message}>{message}</Text>}
          <Btn label="تسجيل الخروج" onPress={() => act(async () => { await signOut(); })} ghost />
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.page}>
        {header}
        <Text style={styles.dayLine}>اليوم {Math.max(dayNo, 0)} من 75</Text>
        <Text style={styles.muted}>{state.start_date}</Text>
        {dayNo < 1 && <Text style={styles.warn}>التحدي لسه ما بدأش</Text>}
        {dayNo > 75 && <Text style={styles.warn}>التحدي خلص</Text>}

        {tab === 'اليوم' && (
          <>
            <View style={styles.panel}>
              <Text style={styles.title}>مهام النهاردة</Text>
              {TASK_KEYS.map((key) => {
                const [title, sub] = TASKS[key];
                const on = !!me?.tasks?.[key];
                return (
                  <TouchableOpacity key={key} style={styles.task} onPress={() => live && toggle(key, on)} disabled={!live}>
                    <View style={[styles.check, on && styles.checked]} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.taskTitle}>{title}</Text>
                      <Text style={styles.muted}>{sub}</Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={styles.panel}>
              <Text style={styles.title}>صورة اليوم</Text>
              {myPhoto
                ? <Image source={{ uri: myPhoto }} style={styles.photo} resizeMode="cover" />
                : <Text style={styles.muted}>لسه مفيش صورة النهاردة.</Text>}
              <Btn label={myPhoto ? 'استبدل الصورة' : 'أضف صورة وارفعها'} onPress={addPhoto} ghost />
            </View>

            <View style={styles.panel}>
              <Text style={styles.title}>المياه</Text>
              <Text style={styles.water}>{me?.water_cups || 0} / 16 كوب</Text>
              <View style={styles.row}>
                <View style={{ flex: 1 }}><Btn label="+ كوب" onPress={() => addWater(1)} /></View>
                <View style={{ flex: 1 }}><Btn label="− كوب" onPress={() => addWater(-1)} ghost /></View>
              </View>
            </View>
          </>
        )}

        {tab === 'التمارين' && (
          <View style={styles.panel}>
            <Text style={styles.title}>خطة الأسبوع – متوسط</Text>
            {WEEK.map(([en, ar, place], i) => (
              <View key={en} style={styles.weekRow}>
                <Text style={styles.weekPlace}>اليوم {i + 1} · {place}</Text>
                <Text style={styles.taskTitle}>{en}</Text>
                <Text style={styles.muted}>{ar}</Text>
              </View>
            ))}
          </View>
        )}

        {tab === 'التقدم' && (
          <View style={styles.panel}>
            <Text style={styles.title}>متابعة الجسم</Text>
            <TextInput style={styles.input} value={weight} onChangeText={setWeight} keyboardType="decimal-pad" placeholder="وزنك بالكيلو" placeholderTextColor="#777" />
            <Text style={styles.title}>ملاحظات اليوم</Text>
            <TextInput style={[styles.input, styles.area]} value={notes} onChangeText={setNotes} multiline placeholder="النوم والطاقة والإجهاد..." placeholderTextColor="#777" />
            <Btn label="حفظ" onPress={saveBody} />
          </View>
        )}

        {tab === 'المنافسة' && (
          <>
            <View style={styles.panel}>
              <Text style={styles.title}>{state.title}</Text>
              <Text style={styles.muted}>كود الدعوة</Text>
              <Text style={styles.code}>{state.invite_code || '—'}</Text>
              {!!state.invite_code && <Btn label="انسخ الكود" onPress={copyCode} ghost />}
              {!partner && <Text style={styles.muted}>مستني صاحبك ينضم بالكود ده.</Text>}
            </View>

            <View style={styles.panel}>
              <Text style={styles.title}>صاحبك: {partner ? partner.display_name : 'لسه محدش انضم'}</Text>
              {partner && (
                <>
                  {TASK_KEYS.map((key) => {
                    const on = !!partner.tasks?.[key];
                    return (
                      <View key={key} style={styles.task}>
                        <View style={[styles.check, on && styles.checked]} />
                        <Text style={[styles.taskTitle, { flex: 1 }]}>{TASKS[key][0]}</Text>
                      </View>
                    );
                  })}
                  <Text style={styles.muted}>المياه: {partner.water_cups || 0} / 16</Text>
                  {partner.weight_kg != null && <Text style={styles.muted}>الوزن: {partner.weight_kg} كجم</Text>}
                  {!!partner.notes && <Text style={styles.muted}>ملاحظات: {partner.notes}</Text>}
                  {partnerPhoto
                    ? <Image source={{ uri: partnerPhoto }} style={styles.photoSmall} resizeMode="cover" />
                    : <Text style={styles.muted}>مفيش صورة من صاحبك النهاردة.</Text>}
                </>
              )}
            </View>
          </>
        )}

        {tab === 'المدرب' && (
          <View style={styles.panel}>
            <Text style={styles.title}>DUO AI COACH</Text>
            <Text style={styles.muted}>
              المدرب الذكي محتاج خادم آمن بمفتاح مزود الذكاء الاصطناعي، ومفتاح زي ده مينفعش يتحط جوه التطبيق.
              لما نضيف الخادم ده هيشتغل من هنا.
            </Text>
          </View>
        )}

        {tab === 'الإعدادات' && (
          <View style={styles.panel}>
            <Text style={styles.title}>الإعدادات</Text>
            <Text style={styles.muted}>اسمك اللي صاحبك هيشوفه</Text>
            <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="اسمك" placeholderTextColor="#777" />
            <Btn label="حفظ الاسم" onPress={saveName} ghost />
            <Btn label={remindersEnabled() ? 'التذكيرات مفعّلة' : 'تفعيل التذكيرات اليومية'} onPress={reminders} ghost />
            <Text style={styles.muted}>
              {Platform.OS === 'web'
                ? 'التذكيرات في المتصفح بتشتغل طول ما الصفحة مفتوحة، ومحتاجة إذن الإشعارات.'
                : 'التذكيرات اليومية على الموبايل.'}
            </Text>
            <Btn label="تحديث" onPress={() => act(refresh)} ghost />
            <Btn label="تسجيل الخروج" onPress={() => act(async () => { await signOut(); setState(null); })} ghost />
          </View>
        )}

        {busy && <ActivityIndicator color={RED} />}
        {!!message && <Text style={styles.message}>{message}</Text>}
        <Text style={styles.foot}>NO EXCUSES. JUST RESULTS.</Text>
      </ScrollView>

      <View style={styles.tabBar}>
        {TABS.map((t) => (
          <TouchableOpacity key={t} style={styles.tab} onPress={() => setTab(t)}>
            <Text style={[styles.tabText, tab === t && { color: RED }]}>{t}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </SafeAreaView>
  );
}

function Btn({ label, onPress, ghost }: { label: string; onPress: () => void; ghost?: boolean }) {
  return (
    <TouchableOpacity style={[styles.button, ghost && styles.buttonGhost]} onPress={onPress}>
      <Text style={[styles.buttonText, ghost && styles.buttonGhostText]}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: BG },
  page: { padding: 18, gap: 12, paddingBottom: 24 },
  center: { flex: 1, backgroundColor: BG, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  logo: { fontSize: 23, fontWeight: '900', color: '#fff', letterSpacing: 1 },
  who: { color: '#666', fontSize: 10, maxWidth: 150 },
  hero: { color: '#fff', fontSize: 20, fontWeight: '800', marginTop: 8 },
  panel: { backgroundColor: CARD, borderRadius: 16, padding: 16, gap: 10, borderWidth: 1, borderColor: LINE },
  title: { fontSize: 17, fontWeight: '800', color: '#fff' },
  dayLine: { fontSize: 24, fontWeight: '900', color: '#fff' },
  muted: { fontSize: 12.5, color: MUTED, lineHeight: 20 },
  warn: { fontSize: 13, color: '#ffb36b' },
  input: { backgroundColor: BG, borderRadius: 10, padding: 13, color: '#fff', borderWidth: 1, borderColor: '#393940' },
  area: { minHeight: 90, textAlignVertical: 'top' },
  button: { backgroundColor: RED, padding: 14, borderRadius: 11, alignItems: 'center' },
  buttonGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#48484f' },
  buttonText: { color: '#fff', fontWeight: '800' },
  buttonGhostText: { color: '#ddd' },
  task: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#26262b' },
  check: { width: 21, height: 21, borderRadius: 6, borderWidth: 2, borderColor: '#777' },
  checked: { backgroundColor: RED, borderColor: RED },
  taskTitle: { color: '#fff', fontWeight: '700', fontSize: 14 },
  photo: { width: '100%', height: 230, borderRadius: 12, backgroundColor: '#0d0d0d' },
  photoSmall: { width: '100%', height: 190, borderRadius: 12, marginTop: 6, backgroundColor: '#0d0d0d' },
  water: { color: '#fff', fontSize: 22, fontWeight: '900', textAlign: 'center' },
  row: { flexDirection: 'row', gap: 8 },
  weekRow: { backgroundColor: BG, borderRadius: 10, padding: 11, gap: 3, marginTop: 6 },
  weekPlace: { color: RED, fontWeight: '800', fontSize: 12 },
  code: { color: '#fff', fontSize: 28, fontWeight: '900', letterSpacing: 6, textAlign: 'center' },
  message: { color: '#ff9aa2', fontSize: 13, lineHeight: 20 },
  foot: { color: '#555', fontSize: 10, textAlign: 'center', marginTop: 4, letterSpacing: 1 },
  tabBar: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: LINE, paddingVertical: 9, backgroundColor: '#0d0d0d' },
  tab: { flex: 1, alignItems: 'center' },
  tabText: { color: MUTED, fontSize: 10, fontWeight: '700' },
});
