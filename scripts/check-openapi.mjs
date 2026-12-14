// Checks the SDK against the API's OpenAPI document:
// 1. every request the SDK sends is an operation the document has, with the same method;
// 2. the SDK sends an Idempotency-Key exactly where the document declares one;
// 3. the fields of the main object types match the document's schemas.
// Default: the snapshot in scripts/openapi.snapshot.json. `--live` reads
// https://api.monetize.pay/openapi.json instead (a public document; no key is sent).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MonetizePay } from '../dist/esm/index.js';
import { routes } from '../test/routes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const live = process.argv.includes('--live');
const doc = live
  ? await (await fetch('https://api.monetize.pay/openapi.json', { redirect: 'error' })).json()
  : JSON.parse(readFileSync(join(root, 'scripts', 'openapi.snapshot.json'), 'utf8'));
const problems = [];

const operations = [];
// Routes whose answer has no schema in the document: their `expect` and types are checked
// against nothing here (the server source and the tests are the only check).
const unchecked = new Set();
for (const [template, ops] of Object.entries(doc.paths)) {
  const pattern = new RegExp(`^${template.replace(/\{[^}]+\}/g, '[^/]+')}$`);
  for (const [method, op] of Object.entries(ops)) {
    if (!['get', 'post', 'patch', 'delete', 'put'].includes(method)) continue;
    const keyed = (op.parameters ?? []).some((p) => p.in === 'header' && p.name === 'Idempotency-Key');
    // The `object` the 2xx answer declares, where the document has a schema with a const.
    const ok = Object.entries(op.responses ?? {}).find(([code]) => code.startsWith('2'))?.[1];
    const ref = ok?.content?.['application/json']?.schema?.$ref;
    const schema = ref ? doc.components.schemas[ref.split('/').pop()] : undefined;
    const object = schema?.properties?.object?.const ?? null;
    operations.push({ template, pattern, method: method.toUpperCase(), keyed, object });
  }
}

for (const [name, run, , , , object] of routes) {
  const sent = [];
  const fetch = async (url, init) => {
    sent.push({ url: new URL(url), method: init.method, keyed: Boolean(init.headers['Idempotency-Key']) });
    const body = { object, id: 'x_1', platform_reference: 'ord_1', amount_cents: 100, data: [], has_more: false, next_cursor: null };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  await run(new MonetizePay('zp_test_check', { fetch, maxRetries: 0 }));
  for (const request of sent) {
    const op = operations.find((o) => o.method === request.method && o.pattern.test(request.url.pathname));
    if (!op) problems.push(`${name}: ${request.method} ${request.url.pathname} is not in the document`);
    else if (op.keyed !== request.keyed) problems.push(`${name}: sends a key=${request.keyed}, document declares one=${op.keyed} (${op.template})`);
    else if (op.object === null) unchecked.add(name);
    else if (op.object !== object) problems.push(`${name}: expects object ${object}, document answers ${op.object} (${op.template})`);
  }
}

// Object fields: interface in src/types.ts or src/types-billing.ts -> schema in the document.
const types = [readFileSync(join(root, 'src', 'types.ts'), 'utf8'), readFileSync(join(root, 'src', 'types-billing.ts'), 'utf8')].join('\n');
function fields(name) {
  const m = new RegExp(String.raw`(?:export )?interface ${name}(?:<[^{]*>)?(?: extends (\w+))? \{([\s\S]*?)\n\}`).exec(types);
  if (!m) throw new Error(`no interface ${name}`);
  const own = [...m[2].matchAll(/^ {2}(\w+)\??:/gm)].map((x) => x[1]);
  return m[1] ? [...fields(m[1]), ...own] : own;
}
// Fields left out on purpose (Stripe-compatibility switches; not part of this library).
const OMITTED = new Set(['stripe_id', 'billing_details']);
// Per type: fields left out on purpose.
const IMMUTABLE = ['percent_off', 'amount_off', 'currency', 'duration', 'duration_in_months', 'max_redemptions',
  'redeem_by', 'applies_to', 'unit_amount', 'type', 'recurring', 'product', 'code', 'coupon', 'promotion',
  'customer', 'expires_at', 'restrictions'];
const OMITTED_IN = {
  // Stripe-compatibility fields the API accepts only to refuse or ignore them, or that this
  // release does not support (tax, wallets, locale, quantities...).
  CheckoutSessionCreateParams: ['customer_creation', 'automatic_tax', 'payment_method_types', 'ui_mode',
    'billing_address_collection', 'locale', 'submit_type', 'payment_method_collection', 'phone_number_collection',
    'tax_id_collection', 'invoice_creation', 'adaptive_pricing', 'expand'],
  CheckoutSession: ['customer_details', 'wallet', 'automatic_tax', 'customer_creation', 'payment_method_types',
    'monetizepay_payment_status'],
  CheckoutLineItem: [],
  // Not supported in this release (anchors; proration only exists on a change).
  SubscriptionCreateFields: ['billing_cycle_anchor', 'proration_behavior'],
  // Immutable fields the update schemas list only to answer parameter_immutable.
  PriceUpdateParams: IMMUTABLE, CouponUpdateParams: IMMUTABLE, PromotionCodeUpdateParams: IMMUTABLE,
};
const pairs = {
  MerchantConnectParams: 'ConnectCreate', PaymentCaptureParams: 'CaptureRequest', WalletCapabilities: 'WalletCapabilitiesOut',
  Payment: 'PaymentOut', Refund: 'RefundOut', Merchant: 'MerchantOut', Terminal: 'TerminalOut',
  Customer: 'CustomerOut', PaymentMethod: 'PaymentMethodOut', Event: 'EventOut', Delivery: 'DeliveryOut',
  WebhookEndpoint: 'WebhookEndpointOut', WebhookEndpointWithSecret: 'WebhookEndpointCreated', Platform: 'PlatformOut',
  CollectConfig: 'CollectConfigOut', PartialApproval: 'PartialApprovalOut', ProcessorConnection: 'ProcessorConnectionOut',
  PaymentCreateParams: null, MerchantCreateParams: 'MerchantCreate', MerchantUpdateParams: 'MerchantUpdate', MerchantDisconnectParams: 'DisconnectCreate', TerminalCreateParams: 'TerminalCreate',
  CustomerCreateParams: 'CustomerCreate', PaymentMethodCreateParams: 'PaymentMethodCreate',
  WebhookEndpointCreateParams: 'WebhookCreate', WebhookEndpointUpdateParams: 'WebhookUpdate',
  // 0.2.0 billing
  Product: 'ProductOut', ProductCreateParams: 'ProductCreate', ProductUpdateParams: 'ProductUpdate',
  Price: 'PriceOut', PriceCreateParams: 'PriceCreate', PriceUpdateParams: 'PriceUpdate',
  Coupon: 'CouponOut', CouponCreateParams: 'CouponCreate', CouponUpdateParams: 'CouponUpdate',
  PromotionCode: 'PromotionCodeOut', PromotionCodeCreateParams: 'PromotionCodeCreate', PromotionCodeUpdateParams: 'PromotionCodeUpdate',
  DiscountPreview: 'DiscountPreviewOut', DiscountPreviewParams: 'DiscountPreviewRequest',
  CheckoutSession: 'CheckoutSessionOut', CheckoutSessionCreateParams: 'CheckoutSessionCreate', CheckoutConfirmParams: 'CheckoutConfirm',
  CheckoutLineItem: 'CheckoutLineItemOut',
  SubscriptionCreateFields: 'SubscriptionCreate', SubscriptionUpdateParams: 'SubscriptionUpdate',
  InvoicePayParams: 'InvoicePay', InvoicePreviewParams: 'InvoicePreview',
  BillingPortalSessionCreateParams: 'PortalSessionCreate', BillingSettingsUpdateParams: 'BillingSettingsUpdate',
  TestClockCreateParams: 'TestClockCreate',
};
const schemas = doc.components.schemas;
for (const [iface, schemaName] of Object.entries(pairs)) {
  if (!schemaName) continue;
  const schema = schemas[schemaName];
  if (!schema) { problems.push(`schema ${schemaName} is gone`); continue; }
  const ours = new Set(fields(iface));
  const skip = new Set([...OMITTED, ...(OMITTED_IN[iface] ?? [])]);
  const theirs = new Set(Object.keys(schema.properties ?? {}).filter((f) => !skip.has(f) || ours.has(f)));
  for (const f of theirs) if (!ours.has(f)) problems.push(`${iface} lacks ${schemaName}.${f}`);
  for (const f of ours) {
    // The backend deliberately hides this opt-in field from published OpenAPI.
    if (f === 'processor_kind' && ['MerchantCreate', 'ConnectCreate'].includes(schemaName)) continue;
    if (!(schema.properties ?? {})[f]) problems.push(`${iface}.${f} is not in ${schemaName}`);
  }
}
// Payment create: the union of the three method shapes against PaymentCreate.
const create = new Set([...fields('TerminalPaymentCreateParams'), ...fields('KeyedPaymentCreateParams'), ...fields('CardOnFilePaymentCreateParams')]);
for (const f of Object.keys(schemas.PaymentCreate.properties)) if (!create.has(f)) problems.push(`payment create lacks ${f}`);
for (const f of create) if (!schemas.PaymentCreate.properties[f]) problems.push(`payment create field ${f} is not in PaymentCreate`);

const version = doc.info?.version;
if (problems.length) {
  console.error(`OpenAPI ${version} (${live ? 'live' : 'snapshot'}): ${problems.length} problem(s)`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`OpenAPI ${version} (${live ? 'live' : 'snapshot'}): ${routes.length} routes and ${Object.keys(pairs).length} types match`);
console.log(`No answer schema in the document (object name and answer type not checked here): ${unchecked.size} routes`);
for (const name of unchecked) console.log(`  - ${name}`);
