import { test } from "node:test";
import assert from "node:assert/strict";
import { openNetworkBundle, sealNetworkBundle } from "../src/node/transfer.js";

const passphrase = "correct horse battery staple";
const bundle = {
  version: 1,
  devices: [{ id: "local", url: "http://127.0.0.1:4780", token: "secret-token-value" }],
};

test("network bundle envelope round-trips JSON data", () => {
  const encoded = sealNetworkBundle(bundle, passphrase);
  assert.deepEqual(openNetworkBundle(encoded, passphrase), bundle);
});

test("network bundle envelope does not expose plaintext", () => {
  const encoded = sealNetworkBundle(bundle, passphrase);
  assert.equal(encoded.includes("secret-token-value"), false);
  assert.equal(encoded.includes("127.0.0.1"), false);
});

test("network bundle envelope rejects a wrong passphrase", () => {
  const encoded = sealNetworkBundle(bundle, passphrase);
  assert.throws(() => openNetworkBundle(encoded, "another strong passphrase"));
});

test("network bundle envelope rejects tampering", () => {
  const encoded = JSON.parse(sealNetworkBundle(bundle, passphrase)) as Record<string, unknown>;
  encoded.ciphertext = `${String(encoded.ciphertext).slice(0, -4)}AAAA`;
  assert.throws(() => openNetworkBundle(JSON.stringify(encoded), passphrase));
});

test("network bundle envelope rejects weak passphrases and invalid versions", () => {
  assert.throws(() => sealNetworkBundle(bundle, "short"), /too weak/);
  const encoded = JSON.parse(sealNetworkBundle(bundle, passphrase)) as Record<string, unknown>;
  encoded.version = 2;
  assert.throws(() => openNetworkBundle(JSON.stringify(encoded), passphrase), /unsupported/);
});
