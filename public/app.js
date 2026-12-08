import { createBrowserEnv } from './browser.js';
import { createMesa } from './main.js';

createMesa(createBrowserEnv(window)).start();
