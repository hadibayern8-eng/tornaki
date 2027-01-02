/**
 * Locale catalogs shared by the web and mobile clients. Launch languages are English and
 * Arabic with full right-to-left support; French is deferred (owner decision, December 10,
 * 2026). Phase 01 covers the sign-in journey; phase 02 adds the landing page, retailer dashboard and
 * platform console (retail.ts); phase 03 adds loyalty programs and cashier tiles (programs.ts); phase 04 adds checkout, claims and outage receipts (checkout.ts); phase 05 adds wallet, collection, returns, complaints, support and deletion intake (rewards.ts); phase 06 checkpoint 2 adds feature flags and opening hours (foundations.ts); checkpoint 3 adds marketing preferences (preferences.ts); design stage C4 adds the customer's Profile (profile.ts) and the changes of the sign-in methods (sign-in-methods.ts); stage C6 adds the customer's history (history.ts); stage C7.1 adds the notices of the app (notices.ts); stage C7.2 adds its reports of a refused pickup (reports.ts); stage C8 adds the customer's Home (home.ts); stage D1 adds the cashier's workspace (till.ts). Brand and provider names stay in Latin script.
 */
import { checkoutAr, checkoutEn } from './checkout.js';
import { deletionAr, deletionEn } from './deletion.js';
import { foundationsAr, foundationsEn } from './foundations.js';
import { historyAr, historyEn } from './history.js';
import { homeAr, homeEn } from './home.js';
import { noticesAr, noticesEn } from './notices.js';
import { preferencesAr, preferencesEn } from './preferences.js';
import { profileAr, profileEn } from './profile.js';
import { programsAr, programsEn } from './programs.js';
import { reportsAr, reportsEn } from './reports.js';
import { retailAr, retailEn } from './retail.js';
import { rewardsAr, rewardsEn } from './rewards.js';
import { signInMethodsAr, signInMethodsEn } from './sign-in-methods.js';
import { tillAr, tillEn } from './till.js';

export const LOCALES = ['en', 'ar'] as const;
export type Locale = (typeof LOCALES)[number];

/** Each language in its own script, the same in every language: a person finds their own. */
export const LOCALE_NAMES: Readonly<Record<Locale, string>> = { en: 'English', ar: 'العربية' };

export function isLocale(value: unknown): value is Locale {
  return value === 'en' || value === 'ar';
}

export function direction(locale: Locale): 'ltr' | 'rtl' {
  return locale === 'ar' ? 'rtl' : 'ltr';
}

/**
 * Wrap a left-to-right run (a phone number, a code, a reference) in Unicode isolates, so
 * that inside Arabic text its characters keep their order.
 */
export function isolateLtr(text: string): string {
  return `⁦${text}⁩`;
}

/** The longest time zone kept on one line: it fits a 360 dp screen at text size 1.5. */
const ZONE_IN_ONE_PIECE = 22;

/**
 * A time zone's identifier inside a sentence (owner decision 66B): left to right, and never cut inside a
 * name. A usual one stays in one piece (word joiners after its separators, which allow a line break); a
 * longer one may go on after a slash, which a left-to-right mark keeps beside the name before it.
 */
export function timeZoneText(locale: Locale, zone: string): string {
  const afterSlash = zone.length > ZONE_IN_ONE_PIECE ? '\u200e' : '\u2060';
  const text = zone.replaceAll('-', '-\u2060').replaceAll('/', `/${afterSlash}`);
  return locale === 'ar' ? isolateLtr(text) : text;
}

/**
 * Isolate a name whose script runs against the language around it, so that a number or date beside it
 * stays with its own words: "Cedar Cup · 14 كانون الأول". Other text is returned as it is.
 */
export function isolateName(locale: Locale, name: string): string {
  const against = locale === 'ar' ? /[A-Za-z\u00c0-\u024f]/ : /[\u0590-\u08ff]/;
  return against.test(name) ? `\u2068${name}\u2069` : name;
}

/** The form a counted word takes after `count`. English has two, Arabic four that are written apart. */
export type CountForm = 'one' | 'few' | 'many' | 'other';

/**
 * The form for a whole number (Unicode's plural rules, which the app's engine does not carry). Arabic's
 * separate words for none and two share `other`: the number is always written beside the word.
 */
export function countForm(locale: Locale, count: number): CountForm {
  if (count === 1) return 'one';
  if (locale !== 'ar') return 'other';
  const rest = count % 100;
  return rest >= 3 && rest <= 10 ? 'few' : rest >= 11 ? 'many' : 'other';
}

/** As `countForm`, with a form of its own for two: for words that are written without the number in Arabic. */
export const pluralForm = (locale: Locale, count: number): CountForm | 'two' =>
  count === 2 ? 'two' : countForm(locale, count);

/** "a, b and c", and in Arabic each after the first with its own و. */
export function joinWords(locale: Locale, words: readonly string[]): string {
  if (locale === 'ar') return words.join(' و');
  return [words.slice(0, -1).join(', '), ...words.slice(-1)].filter(Boolean).join(' and ');
}

/** Arabic-Indic and Extended Arabic-Indic digits to ASCII, for code and phone entry. */
export function toAsciiDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

const signInEn = {
  // Accessible names of the Logo A artwork (docs/brand/guidelines.md#accessibility). The name stays
  // in Latin script in both languages; an Arabic-script form needs owner approval.
  'brand.name': 'Tornaki',
  'brand.home': 'Tornaki home',
  'signIn.title': 'Sign in to Tornaki',
  'signIn.subtitle': 'Use the same account in the app and on the web.',
  'signIn.continue.google': 'Continue with Google',
  'signIn.continue.apple': 'Continue with Apple',
  'signIn.continue.facebook': 'Continue with Facebook',
  'signIn.or': 'or',
  'signIn.phone.label': 'Mobile number',
  'signIn.phone.body': 'We’ll send a six-digit code via WhatsApp.',
  'signIn.phone.hint': 'Include the country code, for example {example}.',
  'signIn.phone.submit': 'Send code on WhatsApp',
  'signIn.code.title': 'Check WhatsApp',
  'signIn.code.field': 'WhatsApp code',
  'signIn.code.label': 'Enter the 6-digit code we sent on WhatsApp to {phone}.',
  'signIn.code.submit': 'Verify and sign in',
  'signIn.code.resend': 'Resend code',
  'signIn.code.resendIn': 'Resend available in {seconds} s',
  'signIn.code.changeNumber': 'Use a different number',
  'signIn.code.uncertain':
    'WhatsApp has not confirmed delivery yet. If the code arrives, enter it here. Otherwise, resend it in a minute.',
  // The app's code page, where another code can be asked for (owner decision 70, D7).
  'signIn.code.resendAfter': 'Resend after {time}',
  'signIn.code.expired.title': 'Code expired',
  'signIn.code.locked.title': 'Code locked',
  'signIn.code.ended.body': 'We can send a new code on WhatsApp to {phone}.',
  'signIn.code.unconfirmed.title': 'New code not confirmed',
  'signIn.code.unconfirmed.body':
    'We asked for a new code for {phone} but got no answer. If a code arrives on WhatsApp, it cannot be checked here. Ask for another one.',
  'signIn.code.notSent.title': 'Code not sent',
  'signIn.code.notSent.body': 'No new code was sent to {phone}, and the earlier one no longer works.',
  'signIn.phone.sendsTo': 'The code goes to {phone}.',
  'signIn.phone.invalid.country':
    'This is not a complete mobile number for {country}. Check it, or choose another country.',
  'signIn.country.field': 'Country',
  'signIn.country.title': 'Country code',
  'signIn.country.selected': 'Selected: {country}',
  'signIn.country.fromNumber': 'Taken from the number',
  'signIn.country.search': 'Search by country or code',
  'signIn.country.none.title': 'No country found',
  'signIn.country.none.body': 'Check the spelling, or search by code, for example {example}.',
  // The pages before the signed-in area as revision 02 draws them (owner decision 71).
  'entry.title': 'Sign in',
  'entry.continue': 'Continue',
  'verify.title': 'Verify your number',
  'verify.body': 'We sent a 6-digit code on WhatsApp to {phone}.',
  'verify.submit': 'Verify',
  'verify.resendIn.one': 'Resend in {seconds}s',
  'verify.resendIn.few': 'Resend in {seconds}s',
  'verify.resendIn.many': 'Resend in {seconds}s',
  'verify.resendIn.other': 'Resend in {seconds}s',
  'welcome.title': 'One wallet, many shops',
  'welcome.body': 'Scan at checkout to earn stamps, visits or points at participating shops.',
  'welcome.signIn': 'Sign in',
  'language.title': 'Language',
  'language.body': 'Use this language throughout Tornaki.',
  'language.save': 'Save',
  'signIn.code.neverShare': 'Never share your verification code with anyone.',
  'signIn.done.title': 'You are signed in',
  'signIn.done.as': 'Signed in as {name}',
  'signIn.done.unnamed': 'your account',
  'signIn.signOut': 'Sign out',
  'signIn.language': 'العربية',
  'signIn.local.title': 'Local synthetic sign-in',
  'signIn.local.note': 'Development only. Choose a synthetic identity; no real provider is contacted.',
  'signIn.local.newAccount': 'New account',
  'signIn.cancel': 'Back',
  'app.back.held': 'Finish this step first, with the buttons on this screen.',
  'discard.title': 'Discard changes?',
  'discard.message': 'You have unsaved changes. If you leave now, they will be lost.',
  'discard.keep': 'Continue editing',
  'discard.confirm': 'Discard changes',
  'signIn.loading': 'Please wait…',
  'signIn.unavailable': 'Sign-in is not available in this environment.',
  'signIn.providerPending': 'This sign-in method is not configured in this environment yet.',
  'signIn.retry': 'Try again',
  'signIn.signedOut.unconfirmed':
    'You are signed out on this device, but Tornaki could not confirm that the session ended on its servers.',
  'signIn.signInAgain': 'Your sign-in can no longer be used on this device. Sign in again.',
  'signIn.sessionNotSaved':
    'Your session couldn’t be saved on this device, so you are signed out here. Sign in again.',
  // Tokens nobody may use are still on the device. The title and text name what left them there.
  'signIn.cleanup.signIn.title': 'Couldn’t save your sign-in',
  'signIn.cleanup.signIn.message':
    'You are not signed in: Tornaki could not safely save your sign-in on this device. What is left of it must be removed before you continue. Keep the app open and finish the cleanup.',
  'signIn.cleanup.refresh.title': 'Your session couldn’t be saved',
  'signIn.cleanup.refresh.message':
    'Tornaki could not safely save your renewed session on this device, so it can no longer be used here. Keep the app open and finish the cleanup, then sign in again.',
  'signIn.cleanup.signOut.title': 'Sign-out is not complete',
  'signIn.cleanup.signOut.message':
    'Tornaki could not remove your sign-in from this device. Keep the app open and try again.',
  'signIn.cleanup.other.title': 'Cleanup is not complete',
  'signIn.cleanup.other.message':
    'A sign-in that can no longer be used must be removed from this device before you continue. Keep the app open and finish the cleanup.',
  'signIn.cleanup.finish': 'Finish cleanup',
  'signIn.storage.unreadable': 'Tornaki could not read the sign-in saved on this device. Try again.',
  'error.invalid_phone': 'Enter a valid mobile number with its country code.',
  'error.rate_limited': 'Too many attempts. Try again in {seconds} seconds.',
  // A refused request for another code: the wait stands beside it and counts down.
  'error.resend_limited':
    'No new code was sent: there were too many requests. Ask again when the wait is over.',
  'error.verification_unavailable':
    'We cannot send WhatsApp codes right now. Try again later, or continue with Google, Apple or Facebook.',
  'error.whatsapp_unreachable': 'This number cannot receive WhatsApp messages.',
  'error.invalid_code': 'That code is not right. Attempts left: {attempts}.',
  'error.challenge_expired': 'This code has expired. Request a new one.',
  'error.sign_in_not_kept':
    'You are not signed in: this device could not save the sign-in. Free up some storage and try again.',
  'error.challenge_locked': 'Too many wrong codes. Request a new one.',
  'error.phone_in_use':
    'This number is already verified on another account. Sign in the way you did before, or contact support.',
  'error.identity_provider_unavailable': 'Sign-in is temporarily unavailable. Try again shortly.',
  'error.invalid_credential': 'We could not verify that sign-in. Try again.',
  'error.network': 'We cannot reach Tornaki. Check your connection and try again.',
  'error.generic': 'Something went wrong. Try again.',
} as const;

const en = {
  ...signInEn,
  ...retailEn,
  ...programsEn,
  ...checkoutEn,
  ...rewardsEn,
  ...historyEn,
  ...homeEn,
  ...tillEn,
  ...noticesEn,
  ...reportsEn,
  ...foundationsEn,
  ...preferencesEn,
  ...profileEn,
  ...deletionEn,
  ...signInMethodsEn,
} as const;

export type MessageKey = keyof typeof en;

const signInAr: Record<keyof typeof signInEn, string> = {
  'brand.name': 'Tornaki',
  'brand.home': 'الصفحة الرئيسية لـ Tornaki',
  'signIn.title': 'تسجيل الدخول إلى Tornaki',
  'signIn.subtitle': 'استخدم الحساب نفسه في التطبيق وعلى الويب.',
  'signIn.continue.google': 'المتابعة باستخدام Google',
  'signIn.continue.apple': 'المتابعة باستخدام Apple',
  'signIn.continue.facebook': 'المتابعة باستخدام Facebook',
  'signIn.or': 'أو',
  'signIn.phone.label': 'رقم الهاتف المحمول',
  'signIn.phone.body': 'سنرسل رمزًا من ستة أرقام عبر واتساب.',
  'signIn.phone.hint': 'أدخل رمز البلد، مثل {example}.',
  'signIn.phone.submit': 'إرسال الرمز عبر واتساب',
  'signIn.code.title': 'تحقق من واتساب',
  'signIn.code.field': 'رمز واتساب',
  'signIn.code.label': 'أدخل الرمز المؤلّف من 6 أرقام الذي أرسلناه عبر واتساب إلى {phone}.',
  'signIn.code.submit': 'تحقّق وسجّل الدخول',
  'signIn.code.resend': 'إعادة إرسال الرمز',
  'signIn.code.resendIn': 'يمكنك إعادة الإرسال بعد {seconds} ثانية',
  'signIn.code.changeNumber': 'استخدام رقم آخر',
  'signIn.code.uncertain':
    'لم يؤكّد واتساب وصول الرمز بعد. إذا وصلك الرمز فأدخله هنا، وإلّا فأعد إرساله بعد دقيقة.',
  'signIn.code.resendAfter': 'إعادة الإرسال بعد {time}',
  'signIn.code.expired.title': 'انتهت صلاحية الرمز',
  'signIn.code.locked.title': 'الرمز مقفل',
  'signIn.code.ended.body': 'يمكننا إرسال رمز جديد عبر واتساب إلى {phone}.',
  'signIn.code.unconfirmed.title': 'الرمز الجديد غير مؤكّد',
  'signIn.code.unconfirmed.body':
    'طلبنا رمزًا جديدًا للرقم {phone} ولم يصلنا رد. إذا وصلك رمز عبر واتساب فلا يمكن التحقق منه هنا. اطلب رمزًا آخر.',
  'signIn.code.notSent.title': 'لم يُرسل الرمز',
  'signIn.code.notSent.body': 'لم يُرسل رمز جديد إلى {phone}، ولم يعد الرمز السابق صالحًا.',
  'signIn.phone.sendsTo': 'سيُرسل الرمز إلى {phone}.',
  'signIn.phone.invalid.country': 'هذا ليس رقم هاتف محمول كاملًا في {country}. راجعه أو اختر بلدًا آخر.',
  'signIn.country.field': 'البلد',
  'signIn.country.title': 'رمز البلد',
  'signIn.country.selected': 'البلد المختار: {country}',
  'signIn.country.fromNumber': 'يُؤخذ من الرقم',
  'signIn.country.search': 'ابحث بالبلد أو الرمز',
  'signIn.country.none.title': 'لم يُعثر على أي بلد',
  'signIn.country.none.body': 'تحقّق من الكتابة، أو ابحث بالرمز، مثل {example}.',
  'entry.title': 'تسجيل الدخول',
  'entry.continue': 'متابعة',
  'verify.title': 'تحقّق من رقمك',
  'verify.body': 'أرسلنا رمزًا من 6 أرقام عبر واتساب إلى {phone}.',
  'verify.submit': 'تحقّق',
  'verify.resendIn.one': 'إعادة الإرسال بعد {seconds} ثانية',
  'verify.resendIn.few': 'إعادة الإرسال بعد {seconds} ثوانٍ',
  'verify.resendIn.many': 'إعادة الإرسال بعد {seconds} ثانية',
  'verify.resendIn.other': 'إعادة الإرسال بعد {seconds} ثانية',
  'welcome.title': 'محفظة واحدة لمتاجر عديدة',
  'welcome.body': 'امسح الرمز عند الدفع لجمع الأختام أو الزيارات أو النقاط لدى المتاجر المشاركة.',
  'welcome.signIn': 'تسجيل الدخول',
  'language.title': 'اللغة',
  'language.body': 'اختر لغة التطبيق.',
  'language.save': 'حفظ',
  'signIn.code.neverShare': 'لا تشارك رمز التحقق مع أي شخص.',
  'signIn.done.title': 'تم تسجيل دخولك',
  'signIn.done.as': 'مسجَّل الدخول باسم {name}',
  'signIn.done.unnamed': 'حسابك',
  'signIn.signOut': 'تسجيل الخروج',
  'signIn.language': 'English',
  'signIn.local.title': 'تسجيل دخول تجريبي محلي',
  'signIn.local.note': 'للتطوير فقط. اختر هوية تجريبية؛ لا يتم الاتصال بأي مزوّد حقيقي.',
  'signIn.local.newAccount': 'حساب جديد',
  'signIn.cancel': 'رجوع',
  'app.back.held': 'أكمل هذه الخطوة أولًا بالأزرار الموجودة في هذه الشاشة.',
  'discard.title': 'هل تريد تجاهل التغييرات؟',
  'discard.message': 'لديك تغييرات غير محفوظة. إذا غادرت الآن فستفقدها.',
  'discard.keep': 'متابعة التعديل',
  'discard.confirm': 'تجاهل التغييرات',
  'signIn.loading': 'يرجى الانتظار…',
  'signIn.unavailable': 'تسجيل الدخول غير متاح في هذه البيئة.',
  'signIn.providerPending': 'طريقة تسجيل الدخول هذه غير مُعدّة في هذه البيئة بعد.',
  'signIn.retry': 'حاول مجددًا',
  'signIn.signedOut.unconfirmed':
    'تم تسجيل خروجك على هذا الجهاز، لكن تعذّر على Tornaki تأكيد إنهاء الجلسة على خوادمه.',
  'signIn.signInAgain': 'لم يعد بالإمكان استخدام تسجيل دخولك على هذا الجهاز. سجّل الدخول مجددًا.',
  'signIn.sessionNotSaved': 'تعذّر حفظ جلستك على هذا الجهاز، فتم تسجيل خروجك هنا. سجّل الدخول مجددًا.',
  'signIn.cleanup.signIn.title': 'تعذّر حفظ تسجيل دخولك',
  'signIn.cleanup.signIn.message':
    'لم يتم تسجيل دخولك: تعذّر على Tornaki حفظ تسجيل دخولك بأمان على هذا الجهاز. يجب إزالة ما تبقّى منه قبل المتابعة. أبقِ التطبيق مفتوحًا وأكمل الإزالة.',
  'signIn.cleanup.refresh.title': 'تعذّر حفظ جلستك',
  'signIn.cleanup.refresh.message':
    'تعذّر على Tornaki حفظ جلستك المجدَّدة بأمان على هذا الجهاز، فلم يعد بالإمكان استخدامها هنا. أبقِ التطبيق مفتوحًا وأكمل الإزالة، ثم سجّل الدخول مجددًا.',
  'signIn.cleanup.signOut.title': 'لم يكتمل تسجيل الخروج',
  'signIn.cleanup.signOut.message':
    'تعذّر على Tornaki إزالة تسجيل دخولك من هذا الجهاز. أبقِ التطبيق مفتوحًا وحاول مجددًا.',
  'signIn.cleanup.other.title': 'لم تكتمل الإزالة',
  'signIn.cleanup.other.message':
    'يجب أن يُزال من هذا الجهاز تسجيل دخول لم يعد بالإمكان استخدامه قبل المتابعة. أبقِ التطبيق مفتوحًا وأكمل الإزالة.',
  'signIn.cleanup.finish': 'إكمال الإزالة',
  'signIn.storage.unreadable': 'تعذّر على Tornaki قراءة تسجيل الدخول المحفوظ على هذا الجهاز. حاول مجددًا.',
  'error.invalid_phone': 'أدخل رقم هاتف محمول صحيحًا مع رمز البلد.',
  'error.rate_limited': 'محاولات كثيرة. حاول مجددًا بعد {seconds} ثانية.',
  'error.resend_limited': 'لم يُرسل رمز جديد لكثرة الطلبات. اطلبه مجددًا بعد انتهاء الانتظار.',
  'error.verification_unavailable':
    'لا يمكننا إرسال رموز واتساب الآن. حاول لاحقًا، أو تابع باستخدام Google أو Apple أو Facebook.',
  'error.whatsapp_unreachable': 'لا يمكن لهذا الرقم استقبال رسائل واتساب.',
  'error.invalid_code': 'الرمز غير صحيح. المحاولات المتبقية: {attempts}.',
  'error.challenge_expired': 'انتهت صلاحية هذا الرمز. اطلب رمزًا جديدًا.',
  'error.sign_in_not_kept':
    'لم يتم تسجيل دخولك: تعذّر على هذا الجهاز حفظ تسجيل الدخول. وفّر مساحة تخزين وحاول مجددًا.',
  'error.challenge_locked': 'أدخلت رموزًا خاطئة عدة مرات. اطلب رمزًا جديدًا.',
  'error.phone_in_use':
    'هذا الرقم موثَّق على حساب آخر. سجّل الدخول بالطريقة التي استخدمتها سابقًا، أو تواصل مع الدعم.',
  'error.identity_provider_unavailable': 'تسجيل الدخول غير متاح مؤقتًا. حاول مجددًا بعد قليل.',
  'error.invalid_credential': 'تعذّر التحقق من تسجيل الدخول. حاول مجددًا.',
  'error.network': 'تعذّر الاتصال بـ Tornaki. تحقّق من اتصالك وحاول مجددًا.',
  'error.generic': 'حدث خطأ ما. حاول مجددًا.',
};

const ar: Record<MessageKey, string> = {
  ...signInAr,
  ...retailAr,
  ...programsAr,
  ...checkoutAr,
  ...rewardsAr,
  ...historyAr,
  ...homeAr,
  ...tillAr,
  ...noticesAr,
  ...reportsAr,
  ...foundationsAr,
  ...preferencesAr,
  ...profileAr,
  ...deletionAr,
  ...signInMethodsAr,
};

export const CATALOGS: Readonly<Record<Locale, Readonly<Record<MessageKey, string>>>> = { en, ar };

/** Look up a message and fill its {placeholders}. Unknown placeholders are left visible. */
export function t(locale: Locale, key: MessageKey, params: Record<string, string | number> = {}): string {
  return CATALOGS[locale][key].replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in params ? String(params[name]) : whole,
  );
}

/** The message for an API error code, falling back to a generic message. */
export function errorMessage(
  locale: Locale,
  code: string | undefined,
  params: Record<string, string | number> = {},
): string {
  const key = `error.${code ?? 'generic'}`;
  return key in en ? t(locale, key as MessageKey, params) : t(locale, 'error.generic');
}
