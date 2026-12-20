import { parentPort, workerData } from 'node:worker_threads';
import { scanTokenUsageHistory } from './token-usage-scan';

parentPort!.postMessage(scanTokenUsageHistory(workerData));
