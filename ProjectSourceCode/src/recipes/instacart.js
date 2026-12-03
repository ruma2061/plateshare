// Supported measurement spellings from the Instacart Developer Platform.
const supported = new Set(('cup cups c gallon gallons gal gals milliliter millilitre milliliters millilitres ml mls ' +
  'liter litre liters litres l pint pints pt pts quart quarts qt qts tablespoon tablespoons tb tbs ' +
  'teaspoon teaspoons ts tsp tspn gram grams g gs kilogram kilograms kg kgs ounce ounces oz pound pounds lb lbs ' +
  'bunch bunches can cans each ears head heads large lrg lge lg medium med md package packages packet small sm').split(' '));
for (const unit of ['fl oz can', 'fl oz container', 'fl oz jar', 'fl oz pouch', 'fl oz ounce', 'pt container',
  'lb bag', 'lb can', 'lb container', 'per lb', 'ounces bag', 'oz bag', 'ounces can', 'oz can',
  'ounces container', 'oz container', 'small ears', 'small head', 'small heads']) supported.add(unit);

function lineItems(items) {
  return items.filter(item => !item.already_have).map(item => {
    const unit = item.unit === 'tbsp' ? 'tablespoon' : item.unit || 'each';
    const line = {
      name: item.name,
      display_text: [item.quantity, item.unit, item.name, item.note].filter(Boolean).join(' '),
    };
    // Free-form recipe units are preserved verbatim for the shopper to review.
    if (supported.has(unit)) line.line_item_measurements = [{ quantity: Number(item.quantity), unit }];
    return line;
  });
}

async function createShoppingLink(line_items, { apiKey = process.env.INSTACART_API_KEY,
  environment = process.env.INSTACART_ENVIRONMENT || 'development', fetchImpl = fetch } = {}) {
  if (!apiKey || !['production', 'development'].includes(environment)) throw new Error('Missing Instacart configuration');
  const base = environment === 'production' ? 'https://connect.instacart.com' : 'https://connect.dev.instacart.tools';
  const response = await fetchImpl(base + '/idp/v1/products/products_link', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ title: 'PlateShare shopping cart', link_type: 'shopping_list', line_items }),
  });
  if (!response.ok) throw new Error('Instacart rejected the shopping list');
  const url = new URL((await response.json()).products_link_url);
  const validHost = /^(?:[a-z0-9-]+\.)*instacart\.com$/.test(url.hostname)
    || (environment === 'development' && /^(?:[a-z0-9-]+\.)+instacart\.tools$/.test(url.hostname));
  if (url.protocol !== 'https:' || !validHost || url.username || url.password || url.port) {
    throw new Error('Unexpected Instacart destination');
  }
  return url.href;
}

module.exports = { createShoppingLink, lineItems };
