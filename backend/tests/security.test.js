import test, { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import AdmZip from 'adm-zip';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret-for-security-suite-only';
process.env.RATE_LIMIT_AUTH_MAX = '5';

const { createApp } = await import('../server.js');
const { default: User } = await import('../models/User.js');
const { default: Repository } = await import('../models/Repository.js');
const { default: RepositoryFile } = await import('../models/RepositoryFile.js');
const { default: VectorChunk } = await import('../models/VectorChunk.js');
const { default: ChatSession } = await import('../models/ChatSession.js');
import {
  validateRelativeFilePath,
  resolveSafeWorkspacePath,
  writeWorkspaceFile,
  readWorkspaceFile,
} from '../utils/workspaceManager.js';
import {
  isSensitiveOrExcludedFile,
  extractSafeZipFiles,
  UPLOAD_LIMITS,
} from '../utils/fileSecurity.js';
import buildRepositoryContext from '../utils/contextBuilder.js';

const OWNER_ID = new mongoose.Types.ObjectId('650000000000000000000001');
const OTHER_USER_ID = new mongoose.Types.ObjectId('650000000000000000000002');
const REPO_ID = new mongoose.Types.ObjectId('6500000000000000000000aa');

const ownerToken = jwt.sign({ id: OWNER_ID.toString() }, process.env.JWT_SECRET, {
  expiresIn: '1h',
});
const otherToken = jwt.sign({ id: OTHER_USER_ID.toString() }, process.env.JWT_SECRET, {
  expiresIn: '1h',
});

let server;
let baseUrl;
let origUserFindById;
let origRepoFindById;
let origRepoDeleteOne;
let origRepoFileFind;
let origRepoFileFindOne;
let origRepoFileFindOneAndUpdate;
let origRepoFileDeleteMany;
let origVectorDeleteMany;
let origChatFindOne;
let origChatCreate;
let origChatDeleteMany;
const inMemoryFiles = new Map();

const fakeRepo = {
  _id: REPO_ID,
  name: 'demo-repo',
  description: 'Test repo',
  owner: OWNER_ID,
  source: 'upload',
  files: [
    {
      name: 'index.js',
      path: 'src/index.js',
      content: 'console.log("hello");',
      language: 'javascript',
    },
  ],
};

const request = async (method, urlPath, { token, body, headers = {} } = {}) => {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  const text = await res.text();
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
};

describe('Backend Security & Authorization Regression Suite', () => {
  before(async () => {
    origUserFindById = User.findById;
    origRepoFindById = Repository.findById;
    origRepoDeleteOne = Repository.deleteOne;
    origRepoFileFind = RepositoryFile.find;
    origRepoFileFindOne = RepositoryFile.findOne;
    origRepoFileFindOneAndUpdate = RepositoryFile.findOneAndUpdate;
    origRepoFileDeleteMany = RepositoryFile.deleteMany;
    origVectorDeleteMany = VectorChunk.deleteMany;
    origChatFindOne = ChatSession.findOne;
    origChatCreate = ChatSession.create;
    origChatDeleteMany = ChatSession.deleteMany;

    inMemoryFiles.set('src/index.js', {
      repository: REPO_ID,
      owner: OWNER_ID,
      name: 'index.js',
      path: 'src/index.js',
      content: 'console.log("hello");',
      language: 'javascript',
    });

    User.findById = (id) => ({
      select: async () => {
        if (id === OWNER_ID.toString()) {
          return { _id: OWNER_ID, username: 'owner', email: 'owner@example.com' };
        }
        if (id === OTHER_USER_ID.toString()) {
          return { _id: OTHER_USER_ID, username: 'other', email: 'other@example.com' };
        }
        return null;
      },
    });

    Repository.findById = async (id) => {
      if (id?.toString() === REPO_ID.toString()) {
        return fakeRepo;
      }
      return null;
    };

    Repository.deleteOne = async () => ({ deletedCount: 1 });
    RepositoryFile.find = () => ({
      select: () => ({
        sort: () => ({
          lean: async () => Array.from(inMemoryFiles.values()),
        }),
      }),
    });
    RepositoryFile.findOne = ({ path: p }) => ({
      lean: async () => inMemoryFiles.get(p) || null,
    });
    RepositoryFile.findOneAndUpdate = ({ path: p }, { $set }) => ({
      lean: async () => {
        inMemoryFiles.set(p, $set);
        return $set;
      },
    });
    RepositoryFile.deleteMany = async () => ({ deletedCount: inMemoryFiles.size });
    VectorChunk.deleteMany = async () => ({ deletedCount: 0 });
    ChatSession.findOne = async () => ({
      repository: REPO_ID,
      user: OWNER_ID,
      messages: [],
    });
    ChatSession.create = async (doc) => doc;
    ChatSession.deleteMany = async () => ({ deletedCount: 1 });

    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    User.findById = origUserFindById;
    Repository.findById = origRepoFindById;
    Repository.deleteOne = origRepoDeleteOne;
    RepositoryFile.find = origRepoFileFind;
    RepositoryFile.findOne = origRepoFileFindOne;
    RepositoryFile.findOneAndUpdate = origRepoFileFindOneAndUpdate;
    RepositoryFile.deleteMany = origRepoFileDeleteMany;
    VectorChunk.deleteMany = origVectorDeleteMany;
    ChatSession.findOne = origChatFindOne;
    ChatSession.create = origChatCreate;
    ChatSession.deleteMany = origChatDeleteMany;

    const testWorkspaceDir = path.resolve(process.cwd(), 'workspaces', REPO_ID.toString());
    if (fs.existsSync(testWorkspaceDir)) {
      fs.rmSync(testWorkspaceDir, { recursive: true, force: true });
    }

    await new Promise((resolve) => server.close(resolve));
  });

  it('enforces authentication (401) on protected repository, workflow, chat, and file routes', async () => {
    const endpoints = [
      ['GET', `/api/repositories/${REPO_ID}`],
      ['DELETE', `/api/repositories/${REPO_ID}`],
      ['GET', `/api/repositories/${REPO_ID}/workflow`],
      ['GET', `/api/chat/${REPO_ID}`],
      ['GET', `/api/chat/${REPO_ID}/file?path=src/index.js`],
      ['POST', `/api/chat/${REPO_ID}/file`],
    ];

    for (const [method, urlPath] of endpoints) {
      const res = await request(method, urlPath);
      assert.equal(res.status, 401, `${method} ${urlPath} should return 401 without token`);
    }
  });

  it('blocks cross-user repository, workflow, chat, file, and delete access with 403', async () => {
    const getRepo = await request('GET', `/api/repositories/${REPO_ID}`, { token: otherToken });
    assert.equal(getRepo.status, 403);

    const delRepo = await request('DELETE', `/api/repositories/${REPO_ID}`, { token: otherToken });
    assert.equal(delRepo.status, 403);

    const workflow = await request('GET', `/api/repositories/${REPO_ID}/workflow`, {
      token: otherToken,
    });
    assert.equal(workflow.status, 403);

    const chat = await request('GET', `/api/chat/${REPO_ID}`, { token: otherToken });
    assert.equal(chat.status, 403);

    const readFile = await request('GET', `/api/chat/${REPO_ID}/file?path=src/index.js`, {
      token: otherToken,
    });
    assert.equal(readFile.status, 403);

    const writeFile = await request('POST', `/api/chat/${REPO_ID}/file`, {
      token: otherToken,
      body: { path: 'src/index.js', content: 'hacked' },
    });
    assert.equal(writeFile.status, 403);
  });

  it('returns 400 for invalid MongoDB ObjectIds', async () => {
    const res1 = await request('GET', '/api/repositories/not-a-valid-id', { token: ownerToken });
    assert.equal(res1.status, 400);

    const res2 = await request('DELETE', '/api/repositories/12345', { token: ownerToken });
    assert.equal(res2.status, 400);

    const res3 = await request('GET', '/api/chat/invalid-id/file?path=a.js', {
      token: ownerToken,
    });
    assert.equal(res3.status, 400);
  });

  it('prevents path traversal, absolute paths, Windows drive paths, and null bytes', async () => {
    const badPaths = [
      '../server.js',
      '../../.env',
      'src/../../../etc/passwd',
      '/etc/passwd',
      '\\Windows\\System32\\drivers\\etc\\hosts',
      'C:\\Windows\\win.ini',
      'D:secret.txt',
      'src/bad\0file.js',
    ];

    for (const badPath of badPaths) {
      assert.throws(() => validateRelativeFilePath(badPath));
      assert.throws(() => resolveSafeWorkspacePath(REPO_ID.toString(), badPath));

      const res = await request(
        'GET',
        `/api/chat/${REPO_ID}/file?path=${encodeURIComponent(badPath)}`,
        { token: ownerToken }
      );
      assert.equal(res.status, 400, `Path ${badPath} should be rejected with 400`);
    }
  });

  it('allows authorized owner operations including workflow, chat, workspace read/write, and delete', async () => {
    const repoRes = await request('GET', `/api/repositories/${REPO_ID}`, { token: ownerToken });
    assert.equal(repoRes.status, 200);
    assert.equal(repoRes.data.name, 'demo-repo');

    const wfRes = await request('GET', `/api/repositories/${REPO_ID}/workflow`, {
      token: ownerToken,
    });
    assert.equal(wfRes.status, 200);
    assert.ok(Array.isArray(wfRes.data.nodes));

    const chatRes = await request('GET', `/api/chat/${REPO_ID}`, { token: ownerToken });
    assert.equal(chatRes.status, 200);

    const writeRes = await request('POST', `/api/chat/${REPO_ID}/file`, {
      token: ownerToken,
      body: { path: 'src/index.js', content: 'console.log("updated");' },
    });
    assert.equal(writeRes.status, 200);
    assert.equal(writeRes.data.success, true);

    const readRes = await request('GET', `/api/chat/${REPO_ID}/file?path=src/index.js`, {
      token: ownerToken,
    });
    assert.equal(readRes.status, 200);
    assert.equal(readRes.data.content, 'console.log("updated");');

    // Direct async MongoDB workspaceManager check
    assert.equal(
      await readWorkspaceFile(REPO_ID.toString(), OWNER_ID, 'src/index.js'),
      'console.log("updated");'
    );
    await writeWorkspaceFile(REPO_ID.toString(), OWNER_ID, 'src/new.js', 'export const x = 1;');
    assert.equal(
      await readWorkspaceFile(REPO_ID.toString(), OWNER_ID, 'src/new.js'),
      'export const x = 1;'
    );

    const delRes = await request('DELETE', `/api/repositories/${REPO_ID}`, { token: ownerToken });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.success, true);
  });

  it('rejects unsafe ZIP archives with path traversal or excessive entries', () => {
    const traversalZip = new AdmZip();
    traversalZip.addFile('evil.txt', Buffer.from('pwned'));
    traversalZip.getEntries()[0].entryName = '../../evil.txt';
    assert.throws(
      () => extractSafeZipFiles(traversalZip, () => 'text'),
      /Unsafe archive entry path/
    );

    const manyEntriesZip = new AdmZip();
    for (let i = 0; i < UPLOAD_LIMITS.MAX_ARCHIVE_ENTRIES + 2; i++) {
      manyEntriesZip.addFile(`file_${i}.txt`, Buffer.from('a'));
    }
    assert.throws(
      () => extractSafeZipFiles(manyEntriesZip, () => 'text'),
      /maximum allowed entry count/
    );
  });

  it('filters sensitive files and excluded directories while keeping safe files', () => {
    const blocked = [
      '.env',
      '.env.local',
      '.env.production',
      'certs/mypassword.pem',
      'keys/private.key',
      '.ssh/id_rsa',
      'config/credentials.json',
      'node_modules/express/index.js',
      '.git/config',
    ];
    for (const filePath of blocked) {
      assert.equal(isSensitiveOrExcludedFile(filePath), true, `${filePath} should be excluded`);
    }

    const allowed = ['.env.example', 'src/App.jsx', 'backend/server.js', 'README.md'];
    for (const filePath of allowed) {
      assert.equal(isSensitiveOrExcludedFile(filePath), false, `${filePath} should be allowed`);
    }
  });

  it('handles regex special characters safely in contextBuilder and excludes sensitive files', () => {
    const repo = {
      files: [
        { path: '.env', name: '.env', content: 'SECRET_KEY=12345', language: 'text' },
        { path: 'src/app.js', name: 'app.js', content: 'function init() {}', language: 'javascript' },
      ],
    };

    const result = buildRepositoryContext(repo, 'explain [unclosed (regex+ .*?\\');
    assert.equal(result.relevantFiles.length, 1);
    assert.equal(result.relevantFiles[0].path, 'src/app.js');
    assert.ok(result.context.includes('--- BEGIN UNTRUSTED REPOSITORY FILE ---'));
    assert.ok(!result.context.includes('SECRET_KEY=12345'));
  });

  it('enforces rate limiting on authentication endpoints (429)', async () => {
    let hit429 = false;
    for (let i = 0; i < 8; i++) {
      const res = await request('POST', '/api/auth/login', {
        body: { emailOrUsername: '', password: '' },
      });
      if (res.status === 429) {
        hit429 = true;
        break;
      }
    }
    assert.equal(hit429, true, 'Auth endpoint should return 429 after exceeding rate limit');
  });

  it('serves /health endpoint for deployment health checks', async () => {
    const res = await request('GET', '/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.status, 'ok');
  });
});
