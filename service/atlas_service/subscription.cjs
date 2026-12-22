"use strict";
require("../../engine.js");
require("./static/confluence.js");
require("./static/radar.js");
require("./static/subscription.js");
const { item, pack, cutoff, previous, rule } = JSON.parse(
  require("node:fs").readFileSync(0, "utf8"),
);
const current = AtlasSubscription.observe(item, pack, cutoff);
process.stdout.write(
  JSON.stringify(AtlasSubscription.evaluate(rule, previous, current)),
);
