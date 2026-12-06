# أداة متجر زد (Zid Agent) — مرحة العيد

أداة بتدير متجر **مرحة العيد** على زد (رقم المتجر 3085426): بتقرا المنتجات، بتعمل خطة تعديل، وبتنفّذها **بس بعد موافقتك**.
بتشتغل بنفس الطريقة اللي بيشتغل فيها داشبورد زد (`hermod.zid.sa`) برمز جلسة المدير.

## القواعد الثابتة (مبرمجة جوّا الأداة)
1. **ما في تعديل بدون موافقة**: كل تعديل بيمرّ بخطة (جدول: المنتج، الحقل، القديم، الجديد) ورمز موافقة من 6 حروف. التنفيذ بيرفض أي رمز غلط.
2. **نسخة احتياطية قبل كل تنفيذ** بمجلد `backups/`، ومنها بنقدر نرجّع القيم (`restore`).
3. **ممنوع الحذف**: الأداة بترفض أي طلب حذف. بدل الحذف: إخفاء المنتج (`"is_published": false`).
4. **الرمز ما بينكتب بالكود ولا بالمحادثة**: من GitHub Secrets أو من إعدادات الجلسة الآمنة.
5. **التجربة أول على منتج واحد**: `--limit 1`.
6. إذا تغيّر المنتج من وقت الخطة، التنفيذ بيوقف وما بيلمس شي.

## الأوامر
```bash
node zid.js list                     # عرض كل المنتجات (السعر، الخصم، الكمية، ظاهر/مخفي)
node zid.js snapshot                 # نسخة احتياطية كاملة لكل المنتجات
node zid.js plan changes.json        # جدول قبل/بعد + رمز موافقة — بدون أي تعديل
node zid.js apply plans/<خطة>.json --confirm <الرمز> --limit 1   # تنفيذ على منتج واحد
node zid.js apply plans/<خطة>.json --confirm <الرمز>              # تنفيذ الكل
node zid.js restore backups/<نسخة>.json plans/<خطة>.json          # خطة ترجيع للقيم القديمة (بدها موافقة)
```

## شكل ملف التعديلات `changes.json`
```json
[
  { "product": "كبريت اصلي !", "set": { "name": { "ar": "كبريت أصلي" }, "price": 29, "sale_price": 25 } },
  { "product": "صادوه",        "set": { "quantity": 50, "is_published": true } },
  { "product": "حلاوة صفراء",  "set": { "is_published": false } },
  { "product": "بكج المدوي",   "add_images": ["صور/1.jpg", "صور/2.jpg"] }
]
```
- `product`: اسم المنتج أو الـid أو SKU.
- الحقول المسموحة: `name`, `description`, `short_description` (كل واحد `{ar, en}`)، `price`, `sale_price`, `cost`, `quantity`, `is_infinite`, `is_published`, `keywords`, `seo`, `sku`, `barcode`, `weight`, `purchase_restrictions`, `requires_shipping`, `is_taxable`, `categories`.
- `add_images`: بيضيف صور للمنتج (ما بيحذف الصور القديمة).

## الرمز (x-manager-token) — من وين وكيف بينحفظ
1. سجّل دخول على dashboard.zid.sa من كروم ← F12 ← **Network** ← اكتب `hermod` ← اضغط سطر `products/...`.
2. **Request headers ← cookie**: انسخ القيمة اللي بعد `xManagerToken=` لحد أول `;`.
3. احفظه:
   - **GitHub**: Settings ← Secrets and variables ← Actions ← New repository secret ← الاسم `ZID_MANAGER_TOKEN`.
   - **بجلسة Claude**: بنموذج السر الآمن، أبداً مش بالمحادثة.
4. الرمز بيبطل إذا عملت تسجيل خروج من زد. وقتها طلّع واحد جديد وحدّث السر.

## التشغيل
### محلياً / بجلسة Claude
```bash
cd zid-agent
export ZID_TOKEN_FILE=/مسار/ملف/الرمز      # أو ZID_MANAGER_TOKEN
export NODE_USE_ENV_PROXY=1                 # بس إذا الشبكة بتمر عبر بروكسي
node zid.js list
```
### على GitHub Actions
تبويب **Actions** ← **Zid Agent** ← **Run workflow**:
- `command`: `list` أو `plan` أو `apply`.
- `changes`: محتوى ملف التعديلات (JSON).
- `confirm`: رمز الموافقة اللي طلع بتشغيل `plan` (بس للتنفيذ).
- `limit`: عدد المنتجات (خليه `1` بأول تجربة).

الخطة والنسخة الاحتياطية بينرفعوا كـ Artifact مع التشغيل.
> المستودع عام: الأداة ما بتطبع ولا بتحفظ أرقام مبيعات (`sold_products_count` وغيره بينشالوا).

## تعديل الثيم (theme.js)
```bash
node theme.js backup                  # نسخة من إعدادات الثيم الحالية (backups/theme-*.json)
node theme.js apply theme-plan.json   # تطبيق خطة: تصنيفات، ألوان، بانرات، أقسام الصفحة الرئيسية، ثم نشر
```
- الخطة بتعمل التصنيفات وبتربط المنتجات فيها بدون ما تشيل أي تصنيف قديم.
- الصور (بانرات وأيقونات) بتنرفع على media.zid.store كصور وصف، فما بتظهر بمعرض أي منتج.
- الأقسام القديمة ما بتنحذف، بتنزل لآخر الصفحة.
- قبل أي تعديل بتنحفظ نسخة من إعدادات الثيم، وزد كمان بتحفظ تاريخ الإعدادات وفيها ترجيع.
