const express = require('express');
const router = express.Router();
const axios = require('axios');
const vm = require('vm');
const { execFile } = require('child_process');
const { prepareExecutableCode } = require('../utils/codeRunnerHarness');

const PAIZA_LANGUAGES = {
  71: 'python3',
  63: 'javascript',
  54: 'cpp',
  62: 'java'
};

const WANDBOX_COMPILERS = {
  71: { compiler: 'cpython-3.15.2' },              // Python 3
  63: { compiler: 'nodejs-20.17.0' },              // JavaScript (Node.js)
  54: { compiler: 'gcc-13.2.0', options: 'c++17' },// C++17
  62: { compiler: 'openjdk-jdk-22+36' }            // Java
};

function normalizeJavaForWandbox(code) {
  // Wandbox compiles Java inside prog.java; non-public classes with main() run directly
  return code.replace(/\bpublic\s+(class|interface|enum|record)\s+([A-Za-z_]\w*)/g, '$1 $2');
}

async function executeViaPaiza(sourceCode, languageId, stdin) {
  const language = PAIZA_LANGUAGES[Number(languageId)];
  if (!language) {
    throw new Error(`Unsupported language ID for Paiza: ${languageId}`);
  }

  const createRes = await axios.post(
    'https://api.paiza.io/runners/create',
    {
      source_code: sourceCode,
      language,
      input: stdin || '',
      api_key: 'guest',
      longpoll: true,
      longpoll_timeout: 10
    },
    {
      timeout: 15000,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'CollabCode/1.0'
      }
    }
  );

  const runnerId = createRes.data?.id;
  if (!runnerId) {
    throw new Error('Paiza did not return a runner id');
  }

  let statusData = createRes.data;
  for (let i = 0; i < 10 && statusData.status !== 'completed'; i++) {
    await new Promise(resolve => setTimeout(resolve, 600));
    const poll = await axios.get('https://api.paiza.io/runners/get_details', {
      params: { id: runnerId, api_key: 'guest' },
      timeout: 10000
    });
    statusData = poll.data;
  }

  if (statusData.status !== 'completed' || statusData.stdout === undefined) {
    const details = await axios.get('https://api.paiza.io/runners/get_details', {
      params: { id: runnerId, api_key: 'guest' },
      timeout: 10000
    });
    statusData = details.data;
  }

  const compileErr = statusData.build_stderr || '';
  const stderr = statusData.stderr || '';
  const stdout = statusData.stdout || '';
  const exitZero = Number(statusData.exit_code) === 0;
  const ok = (statusData.result === 'success' || exitZero) && !compileErr && exitZero;

  return {
    stdout: stdout || null,
    stderr: stderr || (!ok && !compileErr ? (statusData.build_result === 'failure' ? 'Build failed' : `Exited with code ${statusData.exit_code ?? 1}`) : null),
    compile_output: compileErr || null,
    message: null,
    time: statusData.time || null,
    memory: statusData.memory || null,
    status: {
      id: ok ? 3 : (compileErr ? 6 : 11),
      description: ok ? 'Accepted' : (compileErr ? 'Compilation Error' : 'Runtime Error')
    }
  };
}

async function executeViaWandbox(sourceCode, languageId, stdin) {
  const cfg = WANDBOX_COMPILERS[Number(languageId)];
  if (!cfg) {
    throw new Error(`Unsupported language ID for Wandbox: ${languageId}`);
  }

  const codeToSend = Number(languageId) === 62
    ? normalizeJavaForWandbox(sourceCode)
    : sourceCode;

  const payload = {
    compiler: cfg.compiler,
    code: codeToSend,
    stdin: stdin || ''
  };
  if (cfg.options) payload.options = cfg.options;

  const response = await axios.post('https://wandbox.org/api/compile.json', payload, {
    timeout: 15000,
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'User-Agent': 'Mozilla/5.0'
    }
  });
  const d = response.data || {};

  const compileErr = d.compiler_error || d.compiler_message || '';
  const stderr = d.program_error || '';
  const stdout = d.program_output || '';
  const exitOk = d.status === '0' || d.status === 0;

  return {
    stdout: stdout || null,
    stderr: stderr || (!exitOk && !compileErr ? (d.signal ? `Terminated by signal ${d.signal}` : `Exited with status ${d.status}`) : null),
    compile_output: compileErr || null,
    message: null,
    time: null,
    memory: null,
    status: {
      id: exitOk ? 3 : (compileErr ? 6 : 11),
      description: exitOk ? 'Accepted' : (compileErr ? 'Compilation Error' : 'Runtime Error')
    }
  };
}

async function executePublicJudge0(source_code, language_id, stdin) {
  const b64 = (str) => Buffer.from(str || '', 'utf-8').toString('base64');
  const decode = (val) => (val ? Buffer.from(val, 'base64').toString('utf-8') : null);

  const response = await axios.post(
    'https://ce.judge0.com/submissions?base64_encoded=true&wait=true',
    {
      source_code: b64(source_code),
      language_id: Number(language_id),
      stdin: stdin ? b64(stdin) : null
    },
    { timeout: 10000 }
  );

  let data = response.data;
  let attempts = 0;
  while (data?.token && (data.status?.id === 1 || data.status?.id === 2) && attempts < 10) {
    await new Promise(resolve => setTimeout(resolve, 800));
    const poll = await axios.get(`https://ce.judge0.com/submissions/${data.token}?base64_encoded=true`, {
      timeout: 8000
    });
    data = poll.data;
    attempts++;
  }

  return {
    stdout: decode(data.stdout),
    stderr: decode(data.stderr),
    compile_output: decode(data.compile_output),
    message: decode(data.message),
    time: data.time,
    memory: data.memory,
    status: data.status || { id: 3, description: 'Accepted' }
  };
}

async function executeRapidApiJudge0(source_code, language_id, stdin) {
  const options = {
    method: 'POST',
    url: 'https://judge0-ce.p.rapidapi.com/submissions',
    params: { base64_encoded: 'true', fields: '*' },
    headers: {
      'content-type': 'application/json',
      'Content-Type': 'application/json',
      'X-RapidAPI-Key': process.env.JUDGE0_API_KEY,
      'X-RapidAPI-Host': 'judge0-ce.p.rapidapi.com'
    },
    data: {
      language_id: Number(language_id),
      source_code: Buffer.from(source_code).toString('base64'),
      stdin: stdin ? Buffer.from(stdin).toString('base64') : null
    },
    timeout: 8000
  };

  const submissionResponse = await axios.request(options);
  const token = submissionResponse.data.token;

  let result = null;
  let attempts = 0;
  while (attempts < 12 && !result) {
    await new Promise(resolve => setTimeout(resolve, 800));
    const pollResponse = await axios.get(`https://judge0-ce.p.rapidapi.com/submissions/${token}`, {
      params: { base64_encoded: 'true', fields: '*' },
      headers: {
        'X-RapidAPI-Key': process.env.JUDGE0_API_KEY,
        'X-RapidAPI-Host': 'judge0-ce.p.rapidapi.com'
      },
      timeout: 8000
    });

    const statusId = pollResponse.data.status.id;
    if (statusId !== 1 && statusId !== 2) {
      result = pollResponse.data;
    } else {
      attempts++;
    }
  }

  if (!result) return null;

  const decode = (b64) => (b64 ? Buffer.from(b64, 'base64').toString('utf-8') : null);
  return {
    stdout: decode(result.stdout),
    stderr: decode(result.stderr),
    compile_output: decode(result.compile_output),
    message: decode(result.message),
    time: result.time,
    memory: result.memory,
    status: result.status
  };
}

function executeJavaScriptFallback(sourceCode) {
  const logs = [];
  const errors = [];
  const fmt = (args) => args.map(a => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ');
  const sandbox = {
    console: {
      log: (...args) => logs.push(fmt(args)),
      info: (...args) => logs.push(fmt(args)),
      warn: (...args) => logs.push(fmt(args)),
      error: (...args) => errors.push(fmt(args))
    }
  };
  vm.runInNewContext(sourceCode, sandbox, { timeout: 3000 });
  return {
    stdout: logs.join('\n') || null,
    stderr: errors.join('\n') || null,
    compile_output: null,
    message: null,
    time: '0.01',
    memory: 0,
    status: { id: 3, description: 'Accepted (Local Sandbox)' }
  };
}

function executeLocalPythonFallback(sourceCode, stdin) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.platform === 'win32' ? 'python' : 'python3',
      ['-c', sourceCode],
      { timeout: 5000, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err && err.code === 'ENOENT') {
          return reject(new Error('python3 not installed on server'));
        }
        resolve({
          stdout: stdout || null,
          stderr: stderr || (err ? err.message : null),
          compile_output: null,
          message: null,
          time: null,
          memory: null,
          status: { id: err ? 11 : 3, description: err ? 'Runtime Error' : 'Accepted (Server Python)' }
        });
      }
    );
    if (stdin) {
      child.stdin.write(stdin);
    }
    child.stdin.end();
  });
}

router.post('/run', async (req, res) => {
  try {
    const { source_code, language_id, stdin, problem } = req.body;
    if (!source_code || !String(source_code).trim()) {
      return res.json({
        stdout: null,
        stderr: 'Editor is empty. Write some code before running.',
        compile_output: null,
        status: { id: 11, description: 'Empty Code' }
      });
    }

    const prepared = prepareExecutableCode(source_code, language_id, stdin, problem);
    const codeToRun = prepared.code;
    const stdinToRun = prepared.stdin;

    // 1. Try RapidAPI Judge0 if key is configured and valid
    const hasKey = process.env.JUDGE0_API_KEY &&
      process.env.JUDGE0_API_KEY !== 'your_rapidapi_judge0_key_here' &&
      process.env.JUDGE0_API_KEY !== 'your_judge0_api_key_here';

    if (hasKey) {
      try {
        const rapidRes = await executeRapidApiJudge0(codeToRun, language_id, stdinToRun);
        if (rapidRes) return res.json(rapidRes);
      } catch (rapidErr) {
        console.warn('RapidAPI Judge0 unavailable:', rapidErr.response?.status || rapidErr.message);
      }
    }

    // 2. Primary cloud-friendly executor: Paiza.io (Python, JS, C++, Java)
    try {
      const paizaRes = await executeViaPaiza(codeToRun, language_id, stdinToRun);
      return res.json(paizaRes);
    } catch (paizaErr) {
      console.warn('Paiza execution failed:', paizaErr.response?.status || paizaErr.message);
    }

    // 3. Secondary executor: Wandbox
    try {
      const wandboxRes = await executeViaWandbox(codeToRun, language_id, stdinToRun);
      return res.json(wandboxRes);
    } catch (wandboxErr) {
      console.warn('Wandbox execution failed:', wandboxErr.response?.status || wandboxErr.message);
    }

    // 4. Tertiary fallback: Public Judge0 CE
    try {
      const publicRes = await executePublicJudge0(codeToRun, language_id, stdinToRun);
      return res.json(publicRes);
    } catch (judge0Err) {
      console.warn('Public Judge0 fallback failed:', judge0Err.response?.status || judge0Err.message);
    }

    // 5. Local server fallbacks for JS and Python
    if (Number(language_id) === 63) {
      try {
        return res.json(executeJavaScriptFallback(codeToRun));
      } catch (vmErr) {
        return res.json({
          stdout: null,
          stderr: vmErr.message,
          compile_output: null,
          status: { id: 11, description: 'Runtime Error' }
        });
      }
    }

    if (Number(language_id) === 71) {
      try {
        const pyRes = await executeLocalPythonFallback(codeToRun, stdinToRun);
        return res.json(pyRes);
      } catch (pyErr) {
        console.warn('Local Python fallback unavailable:', pyErr.message);
      }
    }

    return res.json({
      stdout: null,
      stderr: 'All code execution runners are temporarily unavailable. Please try again in a moment.',
      compile_output: null,
      status: { id: 13, description: 'Execution Service Unavailable' }
    });
  } catch (err) {
    console.error('Execution Error:', err.response?.data || err.message);
    res.json({
      stdout: null,
      stderr: err.response?.data?.message || err.message || 'Execution error',
      compile_output: null,
      status: { description: 'Execution Error' },
      time: '0',
      memory: 0
    });
  }
});

module.exports = router;
