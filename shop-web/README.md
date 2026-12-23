# Fero Shop — صفحة المحل على الويب

صفحة عامة لكل محل: الزبون يفتحها من غير حساب، يشوف الأصناف والصور والأسعار، يختار المحافظة فيشوف
سعر التوصيل، ويكتب اسمه ورقمه وعنوانه، والطلب ينزل في تطبيق Fero Store.

## شكل اللينك

```
https://fero-shop-app.web.app/<slug>
```

`<slug>` بيتحدد من التطبيق (شاشة «صفحة المحل»). الافتراضي هو رقم المحل نفسه، وصاحبه يقدر يغيّره
لحاجة تتقال زي `el-nour`. العنوان بيتحفظ في `slugs/<slug>` عشان الصفحة تلاقي المحل منه.

الاستضافة على مشروع **fero-shop-app**، والبيانات (Firestore) لسه في **dokkan-store-7165f** —
الصفحة بتقرا وتكتب هناك بمفتاح المشروع القديم.

## البيانات (Firestore)

| المسار | مين يقرا | مين يكتب |
| --- | --- | --- |
| `slugs/{slug}` | أي حد | صاحب المحل (جهاز من أجهزة المحل) |
| `storefronts/{shop}` | أي حد | صاحب المحل |
| `storefronts/{shop}/products/{p}` | أي حد | صاحب المحل |
| `storefronts/{shop}/orders/{o}` | صاحب المحل بس | **إنشاء: أي حد** · تعديل: صاحب المحل |

سعر الصفحة (`price`) حقل مستقل عن سعر التطبيق. التوصيل خريطة `{المحافظة: السعر}`، وبتتظبط من
التطبيق لكل محافظة على حدة.

### حقول مستند الصفحة

الأساسي اللي القواعد بتطلبه: `name` و `on` و `delivery`. الصفحة بتقرا كمان، **لو التطبيق كتبهم**:

| الحقل | بيظهر فين |
| --- | --- |
| `name` | اسم المحل فوق |
| `note` | سطر تحت الاسم |
| `logo` | صورة المحل في الهيدر |
| `phone` | «تليفون المحل» تحت الأصناف، وفي إيصال التأكيد |
| `address` | «العنوان» تحت الأصناف |
| `hours` | «المواعيد» |
| `deliveryDays` | «التوصيل: خلال …» + في الإيصال |
| `exchangeDays` | «الاستبدال: خلال … يوم» في شاشة التوصيل والاستبدال |
| `policy` | نص حر في نفس الشاشة |

أي حقل مش موجود مش بيظهر — مفيش نص مخترع مكانه.

### حقول الصنف

الأساسي: `name` و `price` و `active`. الصفحة بتستخدم كمان: `photo` (لينك أو data: URL)،
`photos[]` (معرض)، `sizes[]`، `colors[]`، `note`، `order`، `createdAt`، و`type`/`cat` للأقسام.
لو مفيش `type`، القسم بيتحدد من اسم الصنف (تيشرت/قميص/بنطلون…).

## الطلب

الطلب بيتكتب بنفس الشكل اللي التطبيق بيقراه:

```
customer { name, phone, gov, address, note }
items[]  { productId, name, price, qty, size, color }
subtotal, delivery, total, status: 'new', source: 'web', createdAt (int)
```

`phone` لازم يطابق `^01[0-9]{9}$`. رقم الطلب بيتولد في المتصفح وبيتبعت كـ `?documentId=`
فإعادة المحاولة بعد نت قاطع مش بتعمل طلب تاني.

## النشر

من `shop-web/`:

```bash
git pull
firebase deploy --only hosting --project fero-shop-app
```

مفيش build: الصفحة `index.html` + `styles.css` + `app.js` + `gov.js` + `logo.png` بس.
لو الملفات اتغيرت، زوّد رقم `?v=` في `index.html` عشان المتصفحات تجيب الجديد (الملفات محفوظة يوم).

## الاختبار محليًا

```bash
cd public && python3 -m http.server 8099
# بعدين افتح: http://localhost:8099/?shop=<slug>
```

`?shop=` بيغلب المسار، فالصفحة بتتجرّب على نفس البيانات الحقيقية قبل النشر.

## القواعد

`storefront.rules.txt` هو البلوك اللي بيتحط في `firestore.rules` قبل آخر `match /{document=**}`.
`firestore-candidate.rules` هو الملف الكامل بعد الدمج. القواعد منشورة على dokkan-store-7165f.

## The asset version rule (23 Dec)

`index.html` loads `/styles.css`, `/app.js` and `/gov.js` with a `?v=N` suffix. That suffix is the
only thing that tells a phone the file changed: Cloudflare and the browser cache them by URL, so a
returning visitor keeps the old file until the number moves.

**Every change to `styles.css`, `app.js` or `gov.js` must bump `N` in all three tags in
`index.html`.** No exceptions. A deploy that changes a stylesheet without bumping N looks live on
the server and is invisible on his phone - that is exactly what happened to the header logo change
on 23 Dec (v=4 stayed v=4 and his Chrome kept the old CSS).

After deploying, check the live file says the new number:
`curl -s https://fero-shop-app.web.app/ | grep -o 'styles.css?v=[0-9]*'`
