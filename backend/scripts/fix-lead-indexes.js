// Replaces the old "sparse" unique indexes on leads with the partial ones in models/Lead.js.
//   node scripts/fix-lead-indexes.js           shows what is there, changes nothing
//   node scripts/fix-lead-indexes.js --apply   drops the old ones and builds the new ones
// No lead is changed or deleted. Where two leads share an outside id, that index is left out and the ids are listed.
require("dotenv").config();
const mongoose = require("mongoose");
const apply = process.argv.includes("--apply");

async function fix(coll, wanted) {
  const have = await coll.indexes().catch((e) => (e.codeName === "NamespaceNotFound" ? [] : Promise.reject(e)));
  const out = [];
  for (const [key, options] of wanted) {
    const field = Object.keys(key)[1];
    const name = `tenantId_1_${field}_1`;
    const old = have.find((i) => i.name === name);
    if (old?.partialFilterExpression) {
      out.push(`${field}: ok`);
      continue;
    }
    const dups = await coll
      .aggregate([
        { $match: { [field]: { $gt: "" } } },
        { $group: { _id: { t: "$tenantId", v: `$${field}` }, n: { $sum: 1 } } },
        { $match: { n: { $gt: 1 } } },
        { $limit: 20 },
      ])
      .toArray();
    out.push(`${field}: ${old ? "OLD index, blocks new leads" : "no index"}${dups.length ? `, same id on several leads: ${dups.map((d) => d._id.v).join(", ")}` : ""}`);
    if (!apply) continue;
    if (old) await coll.dropIndex(name);
    if (!dups.length) await coll.createIndex(key, { unique: true, partialFilterExpression: options.partialFilterExpression });
    out.push(`${field}: ${dups.length ? "left without an index, merge these leads and run again" : "fixed"}`);
  }
  return out;
}
module.exports = { fix };

if (require.main === module)
  (async () => {
    // The connection must not build indexes by itself before we have looked.
    await mongoose.connect(process.env.MONGO_URI, { autoIndex: false });
    const Lead = require("../models/Lead");
    const wanted = Lead.schema.indexes().filter(([, o]) => o.partialFilterExpression);
    console.log((await fix(Lead.collection, wanted)).join("\n"));
    if (!apply) console.log("Nothing changed. Run again with --apply to fix.");
    await mongoose.disconnect();
    process.exit(0);
  })().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
