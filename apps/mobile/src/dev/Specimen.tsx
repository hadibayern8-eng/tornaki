import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Locale } from '@tornaki/i18n';
import {
  AppText,
  Banner,
  Button,
  Card,
  EmptyState,
  ErrorState,
  FontProvider,
  Icon,
  ListRow,
  LoadingRows,
  LoadingState,
  LocaleArea,
  Screen,
  ScreenHeader,
  TextField,
} from '../ui';
import { ICON_PATHS, type IconName } from '../ui/icon-paths';
import { space } from '../ui/theme';

/**
 * Development only: every shared component in both languages, to photograph beside Astra's specimens.
 * index.ts opens it instead of the app when Metro runs in development with EXPO_PUBLIC_UI_SPECIMEN=1;
 * a production bundle does not contain it. The words are Astra's specimen copy, not product text.
 */
const COPY = {
  en: {
    language: 'العربية',
    pages: ['Type', 'Buttons', 'Fields', 'Rows', 'States', 'Icons'],
    type: ['Your loyalty wallet', 'Sign in to Tornaki', 'Ready to collect', 'Coffee card'],
    body: 'Use the same account in the app and on the web.',
    receipt: 'CC-2091 · G-091',
    long: 'A longer sentence that has to wrap over several lines, so that the line height and the marks can be judged.',
    buttons: [
      'Generate QR',
      'Change details',
      'Void unpaid sale',
      'Read terms',
      'Checking sale…',
      'Waiting for input',
    ],
    reason: 'Enter a receipt first.',
    fields: ['Mobile number', 'WhatsApp code', 'Reason for report', 'POS receipt'],
    hint: 'Include the country code.',
    error: 'Enter a receipt',
    rows: ['Account access', 'English', 'Purchase · 14 Dec', 'Unavailable for now'],
    supporting: 'Cedar Cup · Gemmayzeh',
    banners: ['Shop access removed', 'Settlement pending', 'Preferences saved', 'Not available here'],
    loading: 'Loading programs',
    empty: ['No cards yet', 'Your cards appear here after your first purchase.'],
    failed: 'We cannot reach Tornaki. Check your connection and try again.',
    retry: 'Try again',
  },
  ar: {
    language: 'English',
    pages: ['الخطوط', 'الأزرار', 'الحقول', 'الصفوف', 'الحالات', 'الرموز'],
    type: ['محفظة الولاء في Tornaki', 'تسجيل الدخول إلى Tornaki', 'جاهزة للاستلام', 'بطاقة القهوة'],
    body: 'استخدم الحساب نفسه في التطبيق وعلى الويب.',
    receipt: 'CC-2091 · G-091',
    long: 'جملة أطول تمتدّ على عدة أسطر، ليظهر ارتفاع السطر وتظهر الحركات والتشكيل كاملةً: قُدِّمَت، إِلَّا، آخِرًا.',
    buttons: [
      'إنشاء الرمز',
      'تعديل التفاصيل',
      'إلغاء العملية غير المدفوعة',
      'قراءة الشروط',
      'فحص العملية…',
      'بانتظار الإدخال',
    ],
    reason: 'أدخل مرجع الإيصال أولًا.',
    fields: ['رقم الهاتف', 'رمز واتساب', 'سبب البلاغ', 'إيصال نقطة البيع'],
    hint: 'أدخل رمز البلد.',
    error: 'أدخل مرجع الإيصال',
    rows: ['الوصول إلى الحساب', 'العربية', 'شراء · 14 كانون الأول', 'غير متاح حاليًا'],
    supporting: 'Cedar Cup · الجميزة',
    banners: ['سُحبت صلاحية الفرع', 'التسوية معلّقة', 'حُفظت التفضيلات', 'غير متاح هنا'],
    loading: 'تحميل البرامج',
    empty: ['لا بطاقات بعد', 'تظهر بطاقاتك هنا بعد أول عملية شراء.'],
    failed: 'تعذّر الاتصال بـ Tornaki. تحقّق من اتصالك وحاول مجددًا.',
    retry: 'حاول مجددًا',
  },
} as const;

const nothing = () => undefined;

export default function Specimen() {
  const [locale, setLocale] = useState<Locale>('en');
  const [page, setPage] = useState(0);
  const copy = COPY[locale];
  const pages: ReactNode[] = [
    <TypePage key="type" locale={locale} />,
    <ButtonPage key="buttons" locale={locale} />,
    <FieldPage key="fields" locale={locale} />,
    <RowPage key="rows" locale={locale} />,
    <StatePage key="states" locale={locale} />,
    <IconPage key="icons" />,
  ];
  return (
    <SafeAreaProvider>
      <FontProvider>
        <LocaleArea locale={locale}>
          <Screen
            header={
              <ScreenHeader
                logoLabel="Tornaki"
                back={{ label: 'previous page', onPress: () => setPage((page + 5) % 6) }}
                trailing={
                  <Button
                    variant="link"
                    label={copy.language}
                    onPress={() => setLocale(locale === 'en' ? 'ar' : 'en')}
                  />
                }
              />
            }
            actions={
              <Button
                variant="secondary"
                label={`${page + 1} / 6 · ${copy.pages[page]}`}
                onPress={() => setPage((page + 1) % 6)}
              />
            }
          >
            {pages[page]}
          </Screen>
        </LocaleArea>
      </FontProvider>
    </SafeAreaProvider>
  );
}

function TypePage({ locale }: { locale: Locale }) {
  const { type, body, receipt, long } = COPY[locale];
  return (
    <>
      <AppText variant="display">{type[0]}</AppText>
      <AppText variant="title">{type[1]}</AppText>
      <AppText variant="section">{type[2]}</AppText>
      <AppText variant="card">{type[3]}</AppText>
      <AppText tone="muted">{body}</AppText>
      <AppText variant="supporting" tone="muted">
        {body}
      </AppText>
      <AppText variant="receipt">{receipt}</AppText>
      <Card>
        <AppText variant="display">{long}</AppText>
        <AppText>{long}</AppText>
      </Card>
    </>
  );
}

function ButtonPage({ locale }: { locale: Locale }) {
  const { buttons, reason, long } = COPY[locale];
  return (
    <>
      <Button label={buttons[0]} onPress={nothing} />
      <Button variant="secondary" label={buttons[1]} onPress={nothing} />
      <Button variant="danger" label={buttons[2]} onPress={nothing} />
      <Button variant="link" label={buttons[3]} onPress={nothing} />
      <Button busy label={buttons[4]} busyLabel={buttons[4]} onPress={nothing} />
      <Button disabled disabledReason={reason} label={buttons[5]} onPress={nothing} />
      <AppText variant="supporting" tone="muted">
        {reason}
      </AppText>
      <Button variant="secondary" label={long} onPress={nothing} />
    </>
  );
}

function FieldPage({ locale }: { locale: Locale }) {
  const { fields, hint, error, supporting } = COPY[locale];
  const [phone, setPhone] = useState('+961 3 123 456');
  const [code, setCode] = useState('241803');
  const [reason, setReason] = useState('');
  return (
    <>
      <TextField leftToRight label={fields[0]} hint={hint} value={phone} onChangeText={setPhone} />
      <TextField leftToRight spaced label={fields[1]} value={code} onChangeText={setCode} />
      <TextField label={fields[2]} value={reason} onChangeText={setReason} />
      <TextField leftToRight label={fields[3]} value="G-09" error={error} />
      <TextField disabled label={fields[2]} value={supporting} />
    </>
  );
}

function RowPage({ locale }: { locale: Locale }) {
  const { rows, supporting, banners, long } = COPY[locale];
  return (
    <>
      <View style={styles.rows}>
        <ListRow icon="profile" title={rows[0]} onPress={nothing} />
        <ListRow selected icon="profile" title={rows[1]} onPress={nothing} />
        <ListRow icon="receipt" title={rows[2]} supporting={supporting} onPress={nothing} />
        <ListRow disabled icon="wallet" title={rows[3]} onPress={nothing} />
        <ListRow icon="store" title={long} onPress={nothing} />
      </View>
      <Banner tone="error" message={banners[0]} />
      <Banner tone="info" message={banners[1]} />
      <Banner tone="success" message={banners[2]} />
      <Banner tone="warning" message={banners[3]} />
    </>
  );
}

function StatePage({ locale }: { locale: Locale }) {
  const { loading, empty, failed, retry } = COPY[locale];
  return (
    <>
      <LoadingState label={loading} />
      <LoadingRows label={loading} rows={2} />
      <EmptyState title={empty[0]} body={empty[1]} />
      <ErrorState message={failed} retryLabel={retry} onRetry={nothing} />
    </>
  );
}

function IconPage() {
  return (
    <View style={styles.icons}>
      {(Object.keys(ICON_PATHS) as IconName[]).map((name) => (
        <View key={name} style={styles.icon}>
          <Icon name={name} size={24} />
          <AppText variant="caption" tone="muted" center>
            {name}
          </AppText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  rows: { gap: space[2] },
  icons: { flexDirection: 'row', flexWrap: 'wrap' },
  icon: { width: '25%', alignItems: 'center', gap: space[1], paddingVertical: space[3] },
});
