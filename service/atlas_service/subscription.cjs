"use strict";
require("../../engine.js");
require("./static/review.js");
require("./static/confluence.js");
require("./static/radar.js");
require("./static/subscription.js");
const { item, pack, cutoff, previous, rule } = JSON.parse(
  require("node:fs").readFileSync(0, "utf8"),
);
AtlasSubscription.capture(item, pack, cutoff).then(({ base }) => {
  process.stdout.write(
    JSON.stringify(AtlasSubscription.evaluate(rule, previous, base)),
  );
});
