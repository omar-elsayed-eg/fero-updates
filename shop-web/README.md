# Fero Shop — صفحة المحل على الويب

صفحة عامة لكل محل: الزبون يفتحها من غير حساب، يشوف الأصناف والصور والأسعار، يختار المحافظة
فيشوف سعر التوصيل، ويكتب اسمه ورقمه وعنوانه، والطلب ينزل في تطبيق Fero Store.

## شكل اللينك

```
https://dokkan-store-7165f.web.app/<slug>
```

`<slug>` بيتحدد من التطبيق (شاشة «صفحة المحل»). الافتراضي هو رقم المحل نفسه، وصاحبه يقدر يغيّره
لحاجة تتقال زي `el-nour`. العنوان بيتحفظ في `slugs/<slug>` عشان الصفحة تلاقي المحل منه.

## البيانات (Firestore)

| المسار | مين يقرا | مين يكتب |
| --- | --- | --- |
| `slugs/{slug}` | أي حد | صاحب المحل (جهاز من أجهزة المحل) |
| `storefronts/{shop}` | أي حد | صاحب المحل |
| `storefronts/{shop}/products/{p}` | أي حد | صاحب المحل |
| `storefronts/{shop}/orders/{o}` | صاحب المحل بس | **إنشاء: أي حد** · تعديل: صاحب المحل |

سعر الصفحة (`price`) حقل مستقل عن سعر التطبيق. التوصيل خريطة `{المحافظة: السعر}`، وبتتظبط من
التطبيق لكل محافظة على حدة.

## القواعد

`storefront.rules.txt` هو البلوك اللي بيتحط في `firestore.rules` قبل آخر `match /{document=**}`.
`firestore-candidate.rules` هو الملف الكامل بعد الدمج، جاهز للنشر من الـconsole.

الاختبار: `dev/rules-test.py` بيشغّل الـemulator المحلي ويمشي على الحالات (١٤ حالة: الزبون الغريب،
الطلب الصح، الطلب الغلط، ومحاولات القراءة اللي لازم تترفض).

```bash
java -jar ~/.cache/firebase/emulators/cloud-firestore-emulator-v1.19.8.jar \
  --rules=firestore-candidate.rules --project=demo-test --port=8088 &
python3 dev/rules-test.py
```

## النشر (مرة واحدة)

1. من Firebase Console: فعّل **Hosting** على مشروع `dokkan-store-7165f`.
2. على أي جهاز فيه Node:
   ```bash
   npm i -g firebase-tools
   firebase login
   cd shop-web
   firebase deploy --only hosting
   ```
3. لو المشروع فيه أكتر من موقع، اسم الموقع بيبقى `dokkan-store-7165f.web.app` أو
   `<site>.web.app`، وساعتها اللينك في التطبيق بيتغيّر من `Storefront.pageUrl`.

مفيش سيرفر ومفيش build: الصفحة ثلاث ملفات (`index.html`, `styles.css`, `app.js`) و`gov.js`
بمحافظات مصر الـ27.

## المعاينة محليًا

`dev/` فيه أدوات المعاينة: `seed-demo.py` بيحط محل تجريبي في الـemulator، و`__test*.html` نسخ من
الصفحة بتحوّل الـbase URL للـemulator (في النشر مش موجودة).

## الدفع

كاش أو عند الاستلام. مفيش بوابة دفع ومفيش أي حاجة بتاخد كارت — دي مرحلة لسه.
