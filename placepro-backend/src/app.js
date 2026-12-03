// Keep legacy imports of src/app pointed at the gateway's Express app; service-specific apps live under services/.
module.exports = require("./gateway/app");
