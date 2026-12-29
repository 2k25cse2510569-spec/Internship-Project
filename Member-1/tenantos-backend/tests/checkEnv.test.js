const test = require("node:test");
const assert = require("node:assert/strict");
const { parseMongoHosts, classifyDnsError, hasUriPlaceholder } = require("../scripts/checkEnv");

test("parseMongoHosts extracts hosts for Atlas SRV, replica-set, and local URIs", () => {
  assert.deepEqual(
    parseMongoHosts("mongodb+srv://user:pass@cluster0.abcde.mongodb.net/tenantos_master?w=majority"),
    { scheme: "mongodb+srv", hosts: ["cluster0.abcde.mongodb.net"] }
  );

  assert.deepEqual(
    parseMongoHosts(
      "mongodb://u:p@shard-00.example.net:27017,shard-01.example.net:27017/tenantos_master?ssl=true"
    ),
    { scheme: "mongodb", hosts: ["shard-00.example.net", "shard-01.example.net"] }
  );

  assert.deepEqual(parseMongoHosts("mongodb://127.0.0.1:27017/tenantos_master"), {
    scheme: "mongodb",
    hosts: ["127.0.0.1"],
  });
});

test("hasUriPlaceholder detects unreplaced template tokens", () => {
  assert.equal(hasUriPlaceholder("mongodb+srv://<user>:<pass>@cluster.mongodb.net/db"), true);
  assert.equal(hasUriPlaceholder("mongodb+srv://alice:s3cr3t@cluster.mongodb.net/db"), false);
});

test("classifyDnsError maps ENOTFOUND and timeout codes clearly", () => {
  assert.equal(classifyDnsError({ code: "ENOTFOUND" }), "STALE_OR_INVALID_HOST");
  assert.equal(classifyDnsError({ code: "ETIMEOUT" }), "DNS_TIMEOUT");
  assert.equal(classifyDnsError({ code: "ECONNREFUSED" }), "ECONNREFUSED");
});
