const assert = require("node:assert/strict");
const test = require("node:test");
const { billsPerMember } = require("../../src/lib/workspaceBillingModel.ts");

test("only a paid plan billed per member adds people to the bill", () => {
  assert.equal(billsPerMember({ billing_model: "members", plan: "pro", status: "active" }), true);
  assert.equal(billsPerMember({ billing_model: "members", plan: "pro", status: "past_due" }), true);
  assert.equal(
    billsPerMember({ billing_model: "members", plan: "pro", status: "canceled" }),
    false
  );
  assert.equal(billsPerMember({ billing_model: "members", plan: "free", status: "active" }), false);
  assert.equal(
    billsPerMember({ billing_model: "seats", plan: "business", status: "active" }),
    false
  );
  assert.equal(billsPerMember({ plan: "business", status: "active" }), false);
});
