// Command-line entry point:  jsc -m tests/cli.js   (macOS ships jsc inside JavaScriptCore.framework)
import { run } from './harness.js';
import './score.test.js';
import './audio.test.js';

run();
