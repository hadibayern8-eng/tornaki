# Copy and formatting

English-Arabic.csv pairs titles, bodies and actions. Existing-keys.csv preserves relevant repository examples. Rendered-copy.json includes ancillary text by frame. A reused string match still requires context review. Treat sample values as variables, never translate rendered line breaks. Use the current language on return from an external provider.

Use whole messages with localized plural rules. English one and other. For Arabic test zero, one, two, few, many and other with 0, 1, 2, 3, 11 and 102. Proposed stamp counts are لا أختام، ختم واحد، ختمان، {n} أختام، {n} ختمًا، {n} ختم. Use زيارة for a visit and نقطة for a point. State the unit on every amount. Confirm regional grammar with a native reviewer.

|Meaning|English|العربية|
|---|---|---|
|Inclusive visit|1 visit per purchase of {min} or more|زيارة واحدة لكل عملية شراء بقيمة {min} أو أكثر|
|Input|Eligible spend for {program}|الإنفاق المؤهل في {program}|
|Transaction|Purchase total|إجمالي الشراء|
|Settlement|Offer approved · awaiting payment|تم قبول العرض بانتظار الدفع|
|Progress|{earned} of {target} stamps confirmed|تم تأكيد {earned} من أصل {target} أختام|
|Pickup|Earned · not yet collected|مكتسبة ولم تُستلم بعد|
|Deadline|Program ends {end}. Your pickup deadline is {until}.|ينتهي البرنامج في {end}. مهلة استلامك حتى {until}.|
|Status|Expired / temporarily unavailable|منتهية الصلاحية / غير متاحة مؤقتًا|
|QR warning|Purchase code {ref} expires in one minute|تنتهي صلاحية رمز الشراء {ref} بعد دقيقة واحدة|

Revision 01 (F-04, provisional pending owner confirmation): frames display Latin digits 0-9 for every number in both languages, as the implemented formatters do (ar-LB-u-nu-latn in packages/domain formatMinor and formatSpend and in cashier-tiles.ts). Arabic amounts therefore read "4,50 US$" and "450.000 ل.ل." (decimal comma, grouping dot), dates "14 كانون الأول"; inputs keep machine entry values. Arabic-Indic digits remain accepted as input and normalised. Each Latin run inside Arabic text (amount, reference, merchant name) is wrapped in U+2066 … U+2069, as packages/i18n isolateLtr does; in the catalogs these marks stand for runtime isolation and should be applied to parameters, not stored in templates. Merchant names stay as published (F-05): "Cedar Cup", never "سيدر كب". Use en-US and ar-LB with stable Latin digits in operational code runs. Arabic prose may use local digits. Accept both numeral sets and Arabic decimal separator. Normalize before exact minor-unit parsing. Reject conflicting separators, unsupported precision, negatives, currency mismatch and non-integer quantities. Zero is distinct from a missing field. Preserve leading zeros in codes. Format USD 5.00 separately from LBP using the published currency precision. Never derive an exchange rate. Isolate phone, currency, amount, date, ID and code runs on both sides of punctuation. Keep dates in the applicable shop or program zone with explicit time and zone. Use server deadlines and calendar arithmetic for calendar windows, elapsed time for response deadlines. Avoid relative-only deadline text.
