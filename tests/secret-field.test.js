const test = require("node:test");
const assert = require("node:assert/strict");
const { createContentTargeting } = require("../src/content/targeting.js");

const { isSecretField } = createContentTargeting({ utils: {}, state: { hoverState: {} } }, {});

function field(attributes) {
  return Object.assign({
    nodeName: "INPUT",
    type: "text",
    name: "",
    id: "",
    getAttribute: function (name) { return attributes[name] || null; },
  }, attributes);
}

test("fields that hold a secret are recognised by type, autocomplete, name or id", function () {
  assert.equal(isSecretField(field({ type: "password" })), true);
  assert.equal(isSecretField(field({ autocomplete: "one-time-code" })), true);
  for (const name of ["pass", "user_password", "matKhau", "cvv", "cvc2", "cardnumber", "card_number", "otp", "otpCode", "securityCode",
    "ccnumber", "mfa_code", "verification_code", "recovery_key", "api_key", "client_secret", "accessToken",
    "authtoken", "secretkey", "ssh_key", "sms_code", "twoFactorCode", "seed_phrase", "mnemonic"]) {
    assert.equal(isSecretField(field({ name: name })), true, name);
    assert.equal(isSecretField(field({ id: name })), true, name);
  }
});

test("ordinary fields are still recorded", function () {
  for (const name of ["email", "passenger", "compass", "shipping", "code", "discardnote", "coupon_code", "secretary", "tokenizer", "keyword", "author", "acc_num", "zipcode"]) {
    assert.equal(isSecretField(field({ name: name })), false, name);
  }
  assert.equal(isSecretField(field({ nodeName: "TEXTAREA", type: "textarea", name: "private_key" })), true);
  assert.equal(isSecretField(field({ nodeName: "TEXTAREA", type: "textarea", name: "comment" })), false);
  assert.equal(isSecretField({ nodeName: "P" }), false);
  assert.equal(isSecretField(null), false);
});
