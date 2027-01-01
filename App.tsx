import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Image, Platform, SafeAreaView, ScrollView, StyleSheet,
  Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { isSupabaseConfigured, supabase } from './src/lib/supabase';
import {
  BodyState, ChallengeState, TASK_KEYS, askCoach, bodyMetrics, createChallenge, joinChallenge,
  myChallenge, saveBodyMetrics, setDisplayName, setMeasurements, setPhoto, setTask, setWater,
  signIn, signOut, signUp, signedPhotoUrl, uploadPhoto,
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

const TABS = ['اليوم', 'التمارين', 'الجسم', 'المنافسة', 'المدرب', 'الإعدادات'];

const MEASURES: { key: keyof BodyForm; label: string }[] = [
  { key: 'chest', label: 'الصدر' },
  { key: 'waist', label: 'الوسط' },
  { key: 'hips', label: 'الأرداف' },
  { key: 'arm', label: 'الذراع' },
  { key: 'thigh', label: 'الفخذ' },
];

const COACH_ERROR: Record<string, string> = {
  nokey: 'المدرب لسه مش متفعل. مفتاح Gemini لسه ما اتضافش على السيرفر.',
  rate: 'وصلت لحد الرسائل النهاردة. جرّب تاني بكرة.',
  auth: 'الجلسة انتهت. سجّل دخول تاني.',
  network: 'مفيش اتصال. جرّب تاني.',
  timeout: 'المدرب اتأخر في الرد. جرّب تاني.',
  busy: 'خدمة المدرب مشغولة دلوقتي. جرّب تاني بعد شوية.',
  server: 'حصلت مشكلة في السيرفر. جرّب تاني بعد شوية.',
};

type BodyForm = { weight: string; height: string; chest: string; waist: string; hips: string; arm: string; thigh: string };
const EMPTY_FORM: BodyForm = { weight: '', height: '', chest: '', waist: '', hips: '', arm: '', thigh: '' };
type ChatLine = { who: 'me' | 'coach'; text: string };

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`;
}

function seed(field: keyof BodyForm, value: number | null | undefined) {
  return value == null ? '' : String(value);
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
  const [notes, setNotes] = useState('');
  const [myPhoto, setMyPhoto] = useState<string | null>(null);
  const [partnerPhoto, setPartnerPhoto] = useState<string | null>(null);
  const [body, setBody] = useState<BodyState | null>(null);
  const [form, setForm] = useState<BodyForm>(EMPTY_FORM);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [draft, setDraft] = useState('');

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

  // body data is private and independent of the challenge
  useEffect(() => {
    if (!session) { setBody(null); setForm(EMPTY_FORM); return; }
    bodyMetrics()
      .then((b) => {
        setBody(b);
        const c = b.current;
        setForm({
          weight: seed('weight', c?.weight_kg),
          height: seed('height', c?.height_cm),
          chest: seed('chest', c?.chest_cm),
          waist: seed('waist', c?.waist_cm),
          hips: seed('hips', c?.hips_cm),
          arm: seed('arm', c?.arm_cm),
          thigh: seed('thigh', c?.thigh_cm),
        });
      })
      .catch(() => { /* the screen still works, it just starts empty */ });
  }, [session]);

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

  const parseNum = (value: string, label: string): number | null => {
    const v = value.trim().replace(',', '.');
    if (!v) return null;
    const n = Number(v);
    if (!isFinite(n)) throw new Error(`اكتب ${label} بأرقام`);
    return n;
  };

  const doAuth = (signup: boolean) => act(async () => {
    if (!email.trim() || password.length < 6) throw new Error('اكتب إيميل وكلمة سر ٦ حروف على الأقل');
    if (signup) await signUp(email.trim(), password);
    else await signIn(email.trim(), password);
  });

  const doStart = () => act(async () => {
    const raw = startDate.trim() || todayISO();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error('اكتب التاريخ بالشكل ده: 2027-01-01');
    const parsed = new Date(`${raw}T00:00:00`);
    if (isNaN(parsed.getTime())) throw new Error('التاريخ ده مش موجود. اكتبه بالشكل: 2027-01-01');
    setState(await createChallenge(raw));
  });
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

  const saveNotes = () => act(async () => {
    if (!state) return;
    setState(await setMeasurements(state.id, me?.weight_kg ?? null, notes.trim() || null));
    setMessage('الملاحظات اتحفظت');
  });

  // weight is written twice on purpose: to the daily log so the partner sees it,
  // and to body_metrics so it is kept as dated history.
  const saveBody = () => act(async () => {
    const weight = parseNum(form.weight, 'الوزن');
    const height = parseNum(form.height, 'الطول');
    const chest = parseNum(form.chest, 'الصدر');
    const waist = parseNum(form.waist, 'الوسط');
    const hips = parseNum(form.hips, 'الأرداف');
    const arm = parseNum(form.arm, 'الذراع');
    const thigh = parseNum(form.thigh, 'الفخذ');

    if (state && live && weight !== null) {
      setState(await setMeasurements(state.id, weight, me?.notes ?? null));
    }
    const next = await saveBodyMetrics({ weight, height, chest, waist, hips, arm, thigh });
    setBody(next);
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

  const send = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setDraft('');
    setMessage('');
    setChat((c) => [...c, { who: 'me', text }]);
    setBusy(true);
    const res = await askCoach(text);
    setBusy(false);
    if (res.ok) setChat((c) => [...c, { who: 'coach', text: res.reply }]);
    else setChat((c) => [...c, { who: 'coach', text: COACH_ERROR[res.code] || COACH_ERROR.server }]);
  };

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

            <View style={styles.panel}>
              <Text style={styles.title}>ملاحظات اليوم</Text>
              <TextInput style={[styles.input, styles.area]} value={notes} onChangeText={setNotes} multiline
                placeholder="النوم والطاقة والإجهاد..." placeholderTextColor="#777" />
              <Btn label="حفظ الملاحظات" onPress={saveNotes} ghost />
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

        {tab === 'الجسم' && (
          <>
            <View style={styles.panel}>
              <Text style={styles.title}>قياسات الجسم</Text>
              <Text style={styles.muted}>الوزن بالكيلو، والطول والقياسات بالسنتيمتر. بتتحفظ بتاريخ النهاردة.</Text>
              <Text style={styles.fieldLabel}>الوزن (كجم)</Text>
              <TextInput style={styles.input} value={form.weight} keyboardType="decimal-pad" placeholder="مثال 79.4" placeholderTextColor="#777"
                onChangeText={(v) => setForm((f) => ({ ...f, weight: v }))} />
              <Text style={styles.fieldLabel}>الطول (سم)</Text>
              <TextInput style={styles.input} value={form.height} keyboardType="decimal-pad" placeholder="مثال 175" placeholderTextColor="#777"
                onChangeText={(v) => setForm((f) => ({ ...f, height: v }))} />
            </View>

            <View style={styles.panel}>
              <Text style={styles.title}>القياسات (سم)</Text>
              {MEASURES.map(({ key, label }) => (
                <View key={key} style={styles.measureRow}>
                  <Text style={styles.measureLabel}>{label}</Text>
                  <TextInput style={styles.measureInput} value={form[key]} keyboardType="decimal-pad" placeholder="—" placeholderTextColor="#666"
                    onChangeText={(v) => setForm((f) => ({ ...f, [key]: v }))} />
                </View>
              ))}
              <Btn label="حفظ القياسات" onPress={saveBody} />
            </View>

            {!!body?.history?.length && (
              <View style={styles.panel}>
                <Text style={styles.title}>آخر القياسات</Text>
                {body.history.slice(0, 8).map((h, i) => {
                  const prev = body.history[i + 1];
                  const delta = prev && h.weight_kg != null && prev.weight_kg != null
                    ? Number(h.weight_kg) - Number(prev.weight_kg) : null;
                  return (
                    <View key={h.measured_on} style={styles.histRow}>
                      <Text style={styles.histDate}>{h.measured_on}</Text>
                      <Text style={styles.histVal}>{h.weight_kg != null ? `${h.weight_kg} كجم` : '—'}</Text>
                      <Text style={[styles.histDelta, { color: delta == null ? MUTED : delta <= 0 ? '#48D597' : RED }]}>
                        {delta == null ? '' : `${delta > 0 ? '+' : ''}${delta.toFixed(1)}`}
                      </Text>
                    </View>
                  );
                })}
              </View>
            )}
          </>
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
            <Text style={styles.title}>كوتش DUO</Text>
            <Text style={styles.muted}>
              اسأل عن أكل أو تمرين أو نوم. بيرد عليك بالمصري، على أساس ١٨٠٠ كالوري و١٥٠ جرام بروتين و٤ أيام تمرين.
            </Text>
            {chat.length === 0 && <Text style={styles.muted}>مثال: «عايز فطار فيه ٤٠ جرام بروتين»</Text>}
            {chat.map((line, i) => (
              <View key={i} style={[styles.bubble, line.who === 'me' ? styles.bubbleMe : styles.bubbleCoach]}>
                <Text style={[styles.bubbleText, line.who === 'me' && { color: '#fff' }]}>{line.text}</Text>
              </View>
            ))}
            <TextInput style={[styles.input, styles.area]} value={draft} onChangeText={setDraft} multiline
              placeholder="اكتب سؤالك..." placeholderTextColor="#777" />
            <Btn label={busy ? 'بيكتب...' : 'ابعت'} onPress={send} />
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
        <View style={styles.tabBarInner}>
          {TABS.map((t) => {
            const active = tab === t;
            return (
              <TouchableOpacity key={t} style={[styles.tab, active && styles.tabActive]} onPress={() => setTab(t)}>
                <Text numberOfLines={1} style={[styles.tabText, active && styles.tabTextActive]}>{t}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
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
  fieldLabel: { color: '#c9c9c9', fontSize: 12, fontWeight: '700', marginTop: 2 },
  measureRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  measureLabel: { color: '#fff', fontSize: 14, fontWeight: '700', width: 70, textAlign: 'right' },
  measureInput: { flex: 1, backgroundColor: BG, borderRadius: 10, padding: 12, color: '#fff', borderWidth: 1, borderColor: '#393940', textAlign: 'right' },
  histRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#26262b' },
  histDate: { color: MUTED, fontSize: 12, flex: 1, textAlign: 'right' },
  histVal: { color: '#fff', fontSize: 13, fontWeight: '700', width: 80, textAlign: 'right' },
  histDelta: { fontSize: 12, fontWeight: '800', width: 46, textAlign: 'left' },
  bubble: { borderRadius: 14, padding: 12, maxWidth: '92%' },
  bubbleMe: { backgroundColor: '#3a2224', alignSelf: 'flex-end', borderWidth: 1, borderColor: '#5a2c30' },
  bubbleCoach: { backgroundColor: BG, alignSelf: 'flex-start', borderWidth: 1, borderColor: LINE },
  bubbleText: { color: '#e8e8e8', fontSize: 13.5, lineHeight: 22 },
  tabBar: { backgroundColor: BG, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 10 },
  tabBarInner: {
    flexDirection: 'row', backgroundColor: '#141418', borderRadius: 18,
    borderWidth: 1, borderColor: '#33333a', padding: 5, gap: 3,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 10, borderRadius: 13 },
  tabActive: { backgroundColor: RED },
  tabText: { color: MUTED, fontSize: 10, fontWeight: '800', letterSpacing: 0.2 },
  tabTextActive: { color: '#fff', fontWeight: '900' },
});
