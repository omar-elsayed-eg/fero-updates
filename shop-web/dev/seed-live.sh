#!/usr/bin/env bash
# Seeds (or removes) the throwaway shop the live page is proved on.
#   bash seed-live.sh          -> writes «محل تجربة» with three products
#   bash seed-live.sh --delete -> removes the page, the products and the orders
# Needs an admin token in $T (gcloud auth print-access-token), which bypasses the rules.
set -uo pipefail
P=dokkan-store-7165f
B="https://firestore.googleapis.com/v1/projects/$P/databases/(default)/documents"
SHOP=test-shop
: "${T:?T is not set}"
auth=(-H "Authorization: Bearer $T" -H "Content-Type: application/json")

del() { curl -s -o /dev/null -w "del %{http_code} $1\n" -X DELETE "${auth[@]}" "$B/$1"; }

if [ "${1:-}" = "--delete" ]; then
  for i in 1 2 3; do del "storefronts/$SHOP/products/p$i"; done
  for o in $(curl -s "${auth[@]}" "$B/storefronts/$SHOP/orders" | jq -r '.documents[]?.name' 2>/dev/null); do
    del "${o#projects/$P/databases/(default)/documents/}"
  done
  del "storefronts/$SHOP"
  del "slugs/$SHOP"
  echo "removed"
  exit 0
fi

curl -s -o /dev/null -w "page %{http_code}\n" -X PATCH "${auth[@]}" "$B/storefronts/$SHOP" -d '{"fields":{
  "name":{"stringValue":"محل تجربة"},
  "on":{"booleanValue":true},
  "note":{"stringValue":"محل تجربة — بيتشال بعد الاختبار"},
  "delivery":{"mapValue":{"fields":{"الشرقية":{"doubleValue":25},"القاهرة":{"doubleValue":45}}}},
  "updatedAt":{"integerValue":"1766000000000"}}}'
curl -s -o /dev/null -w "slug %{http_code}\n" -X PATCH "${auth[@]}" "$B/slugs/$SHOP" -d '{"fields":{"shop":{"stringValue":"test-shop"}}}'
curl -s -o /dev/null -w "p1 %{http_code}\n" -X PATCH "${auth[@]}" "$B/storefronts/$SHOP/products/p1" -d '{"fields":{
  "name":{"stringValue":"قميص قطن"},"price":{"doubleValue":349},"active":{"booleanValue":true},
  "order":{"integerValue":"1"},"sizes":{"arrayValue":{"values":[{"stringValue":"M"},{"stringValue":"L"}]}},
  "colors":{"arrayValue":{"values":[{"stringValue":"أبيض"},{"stringValue":"أزرق"}]}}}}'
curl -s -o /dev/null -w "p2 %{http_code}\n" -X PATCH "${auth[@]}" "$B/storefronts/$SHOP/products/p2" -d '{"fields":{
  "name":{"stringValue":"بنطلون جينز"},"price":{"doubleValue":520},"active":{"booleanValue":true},
  "order":{"integerValue":"2"},"sizes":{"arrayValue":{"values":[{"stringValue":"32"},{"stringValue":"34"}]}}}}'
curl -s -o /dev/null -w "p3 %{http_code}\n" -X PATCH "${auth[@]}" "$B/storefronts/$SHOP/products/p3" -d '{"fields":{
  "name":{"stringValue":"تيشيرت"},"price":{"doubleValue":260},"active":{"booleanValue":true},
  "order":{"integerValue":"3"}}}'
echo "seeded"
