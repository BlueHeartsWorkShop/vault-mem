import { startMonitorWebServer } from "./web-server.js";

const portArg = Number(process.env.VAULT_MEM_MONITOR_PORT ?? 4173);
const { url } = await startMonitorWebServer({ port: portArg });
console.log(`vault-mem monitor listening on ${url} (loopback only)`);
