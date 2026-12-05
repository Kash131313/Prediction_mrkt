const endpoint = process.env.SHELLNET_GRAPHQL_URL || 'https://shellnet.ackinacki.org/graphql';

const query = `{
  tvm: __type(name: "BlockchainAccountQuery") { fields { name } }
  avm: __type(name: "BlockchainAvmAccount") { fields { name } }
}`;

const response = await fetch(endpoint, {
  method: 'POST',
  headers: {'content-type': 'application/json'},
  body: JSON.stringify({query}),
  signal: AbortSignal.timeout(15_000),
});

if (!response.ok) throw new Error(`SHELLNET_HTTP_${response.status}`);
const body = await response.json();
if (body.errors?.length) throw new Error(`SHELLNET_GRAPHQL_${JSON.stringify(body.errors)}`);

const tvmFields = new Set(body.data?.tvm?.fields?.map(field => field.name));
const avmFields = new Set(body.data?.avm?.fields?.map(field => field.name));
const result = {
  endpoint,
  readOnly: true,
  tvmAccountApi: tvmFields.has('info') && tvmFields.has('transactions'),
  avmAccountApi: avmFields.has('code_hash') && avmFields.has('balances'),
  tvmFields: [...tvmFields].sort(),
  avmFields: [...avmFields].sort(),
  deployment: 'not-performed',
};

if (!result.tvmAccountApi || !result.avmAccountApi) {
  throw new Error(`SHELLNET_SCHEMA_INCOMPATIBLE ${JSON.stringify(result)}`);
}
console.log(JSON.stringify(result, null, 2));
