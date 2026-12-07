class Xiangqi3DApp {
  constructor() {
    window.gameApp = this;
    this.container = document.getElementById('canvas-container');
    this.sfx = new SoundEffects();
    this.engine = new XiangqiEngine();

    this.gameMode = 'inferno';
    this.variantMode = 'xiangqi';
    this.variantRegistry = [
      {
        id: 'xiangqi',
        name: '象棋',
        badge: '传统国粹',
        desc: '三十二子明置排阵，依传统规则博弈',
        icon: 'chess'
      },
      {
        id: 'jieqi',
        name: '揭棋',
        badge: '暗子奇谋',
        desc: '将帅明置，十五子暗布；暗子依初位行棋翻明，相仕可过河',
        icon: 'style'
      }
    ];
    this.currentSceneId = 'bamboo_park';
    this.sceneRegistry = [
      {
        id: 'bamboo_park',
        name: '翠竹石案',
        badge: '听泉雅集',
        desc: '晴日翠竹、青瓷香炉、温润石案与落英微风',
        icon: 'park',
        bgHex: 0xddece0,
        bodyCss: '#ddece0',
        fogDensity: 0.009,
        sunColor: 0xfff8eb,
        sunIntensity: 0.86,
        hemiSky: 0xffffff,
        hemiGround: 0x5c7c58,
        hemiIntensity: 0.66
      },
      {
        id: 'ancient_battlefield',
        name: '楚汉将台',
        badge: '赤壁烽火',
        desc: '暖金斜阳、玄铁将台、青铜火鼎与猎猎战旗',
        icon: 'local_fire_department',
        bgHex: 0x36231a,
        bodyCss: '#36231a',
        fogDensity: 0.009,
        sunColor: 0xffe0b5,
        sunIntensity: 0.88,
        hemiSky: 0xffd2a6,
        hemiGround: 0x4a2f21,
        hemiIntensity: 0.62
      },
      {
        id: 'imperial_study',
        name: '瑶台揽月',
        badge: '云海星宫',
        desc: '白玉莲台、九天皎月、重檐星阁、流云仙雾与临水河灯',
        icon: 'nights_stay',
        bgHex: 0x0d182e,
        bodyCss: '#0d182e',
        fogDensity: 0.0082,
        sunColor: 0xfff4d6,
        sunIntensity: 0.88,
        hemiSky: 0xdbeafe,
        hemiGround: 0x1e293b,
        hemiIntensity: 0.66
      }
    ];
    this.isBusy = false;
    this.gameOver = false;
    this.endgameReasonText = null;
    this.endgameEditor = false;
    this.replayMode = false;
    this.replayBranchActive = false;
    this.replayTrialCheckmated = false;
    this.editorPiece = { color: RED, type: 'k' };
    this.editorErase = false;
    this.customEndgameSnapshot = null;
    this.editorFirstTurn = RED;
    this.threatenedFriendlyIds = new Set();
    this.safeCapturableEnemyIds = new Set();

    this.peer = null;
    this.conn = null;
    this.onlineRole = null;
    this.roomCode = null;
    this.pendingUndoRequest = false;
    this.pendingDrawRequest = false;
    this.pendingRematchRequest = false;

    this.capturedTrayCollapsed = window.innerWidth < 1024;

    this.selectedSquare = null;
    this.legalMovesForSelected = [];

    this.pieceMeshes = new Map();
    this.sharedPieceAssets = null;
    this.sharedIndicatorAssets = null;
    this.activeAnimations = [];
    this.shatterParticles = [];
    this.impactWaves = [];
    this.checkmateHighlightRings = [];
    this.illegalWarningRings = [];
    this.illegalToastTimer = null;
    this.cycleBannerTimer = null;
    this.calloutHideTimer = null;
    this.actionBurstTimer = null;
    this.checkmateVFXAnimations = [];
    this.vfxAtmosphereTimer = 0;
    this.vfxAtmosphereDuration = 0;
    this.lastCheckmatePattern = null;
    this.lastWinnerColor = null;
    this.currentCamPreset = 'red';
    this.lowPowerMode = this.getInitialLowPowerMode();
    this._renderFrameId = null;
    this._lastRenderAt = null;
    this._lastAnimationTickAt = null;
    this._renderElapsed = 0;
    this._renderBoostUntil = 0;
    this._boardPointerActive = false;

    this._raycaster = new THREE.Raycaster();
    this._mouseVec = new THREE.Vector2();
    this._boardPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.15);
    this._intersectPt = new THREE.Vector3();
    this._tempVec3 = new THREE.Vector3();
    this.lastMoveCoords = null;
    this._tempDayColor = new THREE.Color(0xddece0);
    this._tempNightColor = new THREE.Color(0x161224);

    this.ensureVFXDOMTemplates?.();
    this.initAIWorker();
    this.initThree();
    this.ensureSceneEnvironment(this.currentSceneId);
    this.buildChessboard3D();
    this.buildInteractionMarkers();
    this.piecesGroup = new THREE.Group();
    this.scene.add(this.piecesGroup);
    this.checkmateVFXGroup = new THREE.Group();
    this.scene.add(this.checkmateVFXGroup);
    this.syncPiecesFromEngine();
    this.setupControlsAndEvents();
    this.setupRenderQualityControl();

    this.initReplaySession?.(this.engine.board, this.engine.turn, 'standard');
    this.updateRestartButtonLabel();
    this.updateUI();
    this.checkURLParams();

    this.animate = this.animate.bind(this);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pauseRenderLoop();
      else this.scheduleRenderFrame();
    });
    this.scheduleRenderFrame();
  }

  createBlobAIWorker() {
    if (typeof window.__xiangqiAIWorkerBootstrap !== 'function') return null;
    try {
      const src = `(${window.__xiangqiAIWorkerBootstrap.toString()})();`;
      const blob = new Blob([src], { type: 'application/javascript' });
      const blobUrl = URL.createObjectURL(blob);
      const worker = new Worker(blobUrl);
      worker._isBlobWorker = true;
      return worker;
    } catch (_) {
      return null;
    }
  }

  bindAIWorkerEvents(worker) {
    if (!worker) return;
    worker.onmessage = (e) => {
      const request = this.activeAIRequest;
      if (this.aiWorker !== worker || request?.worker !== worker) return;
      this.aiWorkerVerified = true;
      const data = e.data;
      if (data.type === 'progress') {
        if (this.isAIPositionCurrent(request.position)) {
          this.updateTelemetryUI(data.depth, data.nodes, data.score, request.payload.turn);
        }
      } else if (data.type === 'result') {
        if (this.isAIPositionCurrent(request.position)) {
          this.updateTelemetryUI(data.depth, data.nodes, data.score, request.payload.turn);
        }
        this.finishAIRequest(request, data.move);
      }
    };
    worker.onerror = () => {
      if (this.aiWorker !== worker) return;
      const request = this.activeAIRequest;
      const wasBlob = Boolean(worker._isBlobWorker);
      this.disposeAIWorker(worker);
      if (request?.worker !== worker) return;
      clearTimeout(request.timeout);
      if (!wasBlob) {
        const blobWorker = this.createBlobAIWorker();
        if (blobWorker) {
          this.aiWorker = blobWorker;
          this.bindAIWorkerEvents(blobWorker);
          if (this.postAIRequest(request, blobWorker)) return;
        }
      }
      this.fallbackAIRequest(request);
    };
  }

  initAIWorker() {
    this.aiWorker = null;
    this.aiWorkerVerified = false;
    const isFileProtocol = true;
    if (isFileProtocol) {
      const blobWorker = this.createBlobAIWorker();
      if (blobWorker) {
        this.aiWorker = blobWorker;
        this.bindAIWorkerEvents(blobWorker);
        return;
      }
    }
    try {
      this.aiWorker = new Worker('ChineseChessJS/ai-worker.js?v=20261207');
      this.bindAIWorkerEvents(this.aiWorker);
    } catch (_) {
      const blobWorker = this.createBlobAIWorker();
      if (blobWorker) {
        this.aiWorker = blobWorker;
        this.bindAIWorkerEvents(blobWorker);
      }
    }
  }

  captureAIPosition() {
    return {
      generation: this.aiPositionGeneration,
      engine: this.engine,
      board: this.engine.board,
      turn: this.engine.turn,
      ply: this.engine.history.length,
      replayMode: this.replayMode
    };
  }

  isAIPositionCurrent(position) {
    return position.generation === this.aiPositionGeneration && position.engine === this.engine &&
      position.board === this.engine.board && position.turn === this.engine.turn &&
      position.ply === this.engine.history.length && position.replayMode === this.replayMode;
  }

  disposeAIWorker(worker) {
    if (this.aiWorker === worker) this.aiWorker = null;
    worker.onmessage = null;
    worker.onerror = null;
    try { worker.terminate(); } catch (_) { }
  }

  cancelPendingAIMoves() {
    this.aiPositionGeneration = (this.aiPositionGeneration || 0) + 1;
    if (this.hintMoveTimer != null) clearTimeout(this.hintMoveTimer);
    if (this.hintCleanupTimer != null) clearTimeout(this.hintCleanupTimer);
    this.hintMoveTimer = this.hintCleanupTimer = null;
    const request = this.activeAIRequest;
    this.activeAIRequest = null;
    if (request) {
      clearTimeout(request.timeout);
      if (request.worker) this.disposeAIWorker(request.worker);
    }
    const badge = document.getElementById('ai-thinking');
    badge?.classList.add('hidden');
    badge?.classList.remove('inline-flex');
  }

  finishAIRequest(request, move) {
    if (this.activeAIRequest !== request) return;
    clearTimeout(request.timeout);
    this.activeAIRequest = null;
    if (this.isAIPositionCurrent(request.position)) request.callback(move);
  }

  fallbackAIRequest(request) {
    if (this.activeAIRequest !== request) return;
    request.worker = null;
    this.runMainThreadAIFallback(request.payload,
      move => this.finishAIRequest(request, move),
      () => this.activeAIRequest === request && this.isAIPositionCurrent(request.position));
  }

  postAIRequest(request, worker) {
    request.worker = worker;
    try {
      worker.postMessage(request.payload);
    } catch (_) {
      this.disposeAIWorker(worker);
      return false;
    }
    if (this.activeAIRequest !== request) return true;
    const difficulty = request.payload.difficulty;
    const timeoutMs = (difficulty === 'inferno' || difficulty === 'grandmaster_hint') ? 10000 : 5000;
    request.timeout = setTimeout(() => {
      if (this.aiWorker !== worker || this.activeAIRequest !== request) return;
      this.disposeAIWorker(worker);
      this.fallbackAIRequest(request);
    }, timeoutMs);
    return true;
  }

  runMainThreadAIFallback(payload, callback, isCurrent = () => true) {
    setTimeout(() => {
      if (!isCurrent()) return;
      if (typeof window.runXiangqiAIEngine === 'function') {
        const res = window.runXiangqiAIEngine(payload, (prog) => {
          if (isCurrent()) this.updateTelemetryUI(prog.depth, prog.nodes, prog.score, payload.turn);
        });
        if (!isCurrent()) return;
        this.updateTelemetryUI(res.depth, res.nodes, res.score, payload.turn);
        callback(res.move);
        return;
      }
      const forbiddenMoves = payload.forbiddenMoves || [];
      const allMoves = this.engine.getAllLegalMoves(payload.turn);
      const safeMoves = allMoves.filter(
        m => !forbiddenMoves.some(f => f.fr === m.fr && f.fc === m.fc && f.tr === m.tr && f.tc === m.tc)
      );
      callback((safeMoves.length > 0 ? safeMoves : allMoves)[0] || null);
    }, 30);
  }

  updateTelemetryUI(depth, nodes, scoreFromMover, moverColor) {
    const redScore = moverColor === RED ? scoreFromMover : -scoreFromMover;
    const clamped = Math.max(-2500, Math.min(2500, redScore));
    const pct = Math.round(50 + (clamped / 2500) * 45);
    const barEl = document.getElementById('eval-bar-red');
    if (barEl) barEl.style.width = `${pct}%`;

    const telEl = document.getElementById('ai-telemetry-text');
    if (!telEl) return;

    const nodesStr = nodes >= 1000 ? `${(nodes / 1000).toFixed(1)}k` : `${nodes}`;
    if (Math.abs(scoreFromMover) > 25000) {
      const matePly = Math.max(1, Math.ceil((29000 - Math.abs(scoreFromMover)) / 40));
      const winnerName = (scoreFromMover > 0 ? moverColor : (moverColor === RED ? BLACK : RED)) === RED ? '红方' : '黑方';
      telEl.textContent = `${depth} · ${nodesStr} · ${winnerName}胜定 M${matePly}`;
    } else {
      const adv = Math.abs(redScore) < 60 ? '均势' : (redScore > 0 ? `红优 +${Math.round(redScore / 100)}` : `黑优 +${Math.round(-redScore / 100)}`);
      telEl.textContent = depth === '开局库' ? `库着 · ${adv}` : `深${depth} · ${nodesStr} · ${adv}`;
    }
  }

  resetTelemetryUI(customText = null) {
    const barEl = document.getElementById('eval-bar-red');
    if (barEl) barEl.style.width = '50%';
    const telEl = document.getElementById('ai-telemetry-text');
    if (!telEl) return;
    if (customText) {
      telEl.textContent = customText;
      return;
    }
    const isJieqi = (this.engine?.variantMode || this.variantMode) === 'jieqi';
    const modeNames = { pvp: '双人对弈', easy: '简单AI', hard: '困难AI', inferno: '宗师AI' };
    const modeLabel = this.onlineRole ? '联机对弈' : (modeNames[this.gameMode] || '宗师AI');
    if (this.endgameEditor) {
      telEl.textContent = '残局工坊 · 自由布阵';
    } else if (this.replayMode && !this.replayBranchActive) {
      telEl.textContent = `复盘演武 · ${modeLabel}`;
    } else if (this.gameMode === 'pvp' || this.onlineRole) {
      telEl.textContent = `${modeLabel} · 均势`;
    } else if (isJieqi) {
      telEl.textContent = `${modeLabel} · 均势`;
    } else {
      telEl.textContent = `库着就绪 · 均势`;
    }
  }

  getActiveSceneConfig() {
    return this.sceneRegistry.find(s => s.id === this.currentSceneId) || this.sceneRegistry[0];
  }

  ensureSceneEnvironment(sceneId) {
    // 建好的场景组就是缓存。初次进入仅构建当前场景，切回时保留原有对象。
    if (sceneId === 'bamboo_park' && !this.parkGroup) this.buildParkEnvironment();
    if (sceneId === 'ancient_battlefield' && !this.battlefieldGroup) this.buildBattlefieldEnvironment();
    if (sceneId === 'imperial_study' && !this.studyGroup) this.buildImperialStudyEnvironment();
  }

  requestAIMove(color, difficulty, callback) {
    if (this.activeAIRequest) this.cancelPendingAIMoves();
    const historyMoves = this.engine.history.map(h => h.move);
    const forbiddenMoves = this.engine.getForbiddenRepetitionMoves(color);

    const historyBoards = [];
    if (this.replaySnapshots && this.replaySnapshots.length > 0) {
      const startIdx = Math.max(0, this.replaySnapshots.length - 20);
      for (let i = startIdx; i < this.replaySnapshots.length; i++) {
        const s = this.replaySnapshots[i];
        if (s && s.board && s.turn) {
          historyBoards.push({ board: s.board, turn: s.turn });
        } else if (s && s.fen) {
          const parsed = this.parseFENToBoard?.(s.fen);
          if (parsed) historyBoards.push(parsed);
        }
      }
    }

    const isJieqi = this.engine.variantMode === 'jieqi';
    const aiBoard = this.engine.board.map(row => row.map(cell => {
      if (!cell) return null;
      if (cell.isHidden) {
        return {
          id: cell.id,
          color: cell.color,
          type: cell.posType || cell.type,
          posType: cell.posType || cell.type,
          char: cell.char,
          isHidden: true
        };
      }
      return { ...cell };
    }));

    const payload = {
      board: aiBoard,
      turn: color,
      difficulty,
      variantMode: this.engine.variantMode || 'xiangqi',
      historyMoves,
      useBook: !isJieqi && difficulty !== 'easy',
      forbiddenMoves,
      historyBoards
    };
    const request = { position: this.captureAIPosition(), payload, callback, worker: null, timeout: null };
    this.activeAIRequest = request;
    if (!this.aiWorker) this.initAIWorker();
    if (!this.aiWorker || !this.postAIRequest(request, this.aiWorker)) this.fallbackAIRequest(request);
  }

  resolveCurrentAIMove(move) {
    if (!move) return null;
    const piece = this.engine.board[move.fr]?.[move.fc];
    if (!piece || piece.color !== this.engine.turn) return null;
    return this.engine.getLegalMoves(move.fr, move.fc).find(m => m.tr === move.tr && m.tc === move.tc) || null;
  }

  requestRedGrandmasterMove() {
    const side = this.engine.turn;
    if (this.isBusy || this.endgameEditor || (this.gameOver && !this.replayMode) || this.onlineRole || this.replayTrialCheckmated) return;
    if (!this.replayMode && this.gameMode !== 'pvp' && side !== RED) return;
    if (this.activeAIRequest) this.cancelPendingAIMoves();
    if (this.hintCleanupTimer != null) {
      clearTimeout(this.hintCleanupTimer);
      this.hintCleanupTimer = null;
    }
    if (this.replayMode) {
      this.stopReplayAutoPlay?.();
    }
    this.sfx.playHint ? this.sfx.playHint() : this.sfx.playSelect();
    this.isBusy = true;
    this.clearLegalMoveIndicators();
    this.clearGrandmasterHint3D?.();
    this.selectedSquare = null;

    const badge = document.getElementById('ai-thinking');
    const label = document.getElementById('ai-thinking-label');
    badge?.classList.remove('hidden');
    badge?.classList.add('inline-flex');
    if (label) label.textContent = '推演妙手…';

    const hintPosition = this.captureAIPosition();
    this.requestAIMove(side, 'grandmaster_hint', (result) => {
      if (!this.isAIPositionCurrent(hintPosition)) return;
      badge?.classList.add('hidden');
      badge?.classList.remove('inline-flex');
      const move = this.resolveCurrentAIMove(result);
      if (!move || (this.gameOver && !this.replayMode)) {
        this.isBusy = false;
        this.updateUI(this.engine.isInCheck(this.engine.turn));
        return;
      }
      const notation = this.formatChineseMoveNotation(move);
      const mover = this.engine.board[move.fr]?.[move.fc];
      const target = this.engine.board[move.tr]?.[move.tc];
      let tactic = target ? `破阵取${target.char || '子'}` : '锦囊妙手';
      try {
        const after = this.engine.cloneBoard(this.engine.board);
        after[move.tr][move.tc] = mover;
        after[move.fr][move.fc] = null;
        const a = this.engine.classifyMoveAction?.(move, mover, this.engine.board, after);
        if (a?.type === 'jiang') tactic = '雷霆叫将';
        else if (a?.type === 'sha') tactic = '致命叫杀';
        else if (a?.desc) tactic = a.desc;
      } catch (_) { }

      this.showGrandmasterHint3D?.(move);
      this.showCenterCallout(`${notation} · ${tactic}`, side, '锦囊支招');

      this.hintMoveTimer = setTimeout(() => {
        this.hintMoveTimer = null;
        if (!this.isAIPositionCurrent(hintPosition)) return;
        if (this.gameOver && !this.replayMode) {
          this.clearGrandmasterHint3D?.();
          this.isBusy = false;
          return;
        }
        const currentMove = this.resolveCurrentAIMove(move);
        if (!currentMove) {
          this.clearGrandmasterHint3D?.();
          this.isBusy = false;
          this.updateUI(this.engine.isInCheck(this.engine.turn));
          return;
        }
        if (this.replayMode) {
          this.replayHumanColor = side;
          this.prepareReplayBranchAtCurrentStep?.(side);
        }
        this.executeMoveAnimated(currentMove, () => {
          const generation = this.aiPositionGeneration;
          this.hintCleanupTimer = setTimeout(() => {
            this.hintCleanupTimer = null;
            if (generation === this.aiPositionGeneration) this.clearGrandmasterHint3D?.();
          }, 800);
        });
      }, 650);
    });
  }

  formatChineseMoveNotation(move) {
    const p = this.engine.board[move.fr]?.[move.fc];
    if (!p) return '妙手';
    const red = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
    const black = ['１', '２', '３', '４', '５', '６', '７', '８', '９'];
    const col = c => p.color === RED ? red[8 - c] : black[c];
    const step = n => p.color === RED ? red[Math.max(0, n - 1)] : black[Math.max(0, n - 1)];
    const dr = move.tr - move.fr;
    const activeType = p.isHidden ? (p.posType || p.type) : p.type;
    let action = '平', target = col(move.tc);
    if (dr !== 0) {
      action = (p.color === RED ? dr < 0 : dr > 0) ? '进' : '退';
      target = ['n', 'b', 'a'].includes(activeType) ? col(move.tc) : step(Math.abs(dr));
    }
    if (p.isHidden) {
      const revealChar = p.realChar || PIECE_CHARS[p.color]?.[p.realType] || '子';
      return `揭${revealChar}${col(move.fc)}${action}${target}`;
    }
    return `${p.char || PIECE_CHARS[p.color]?.[p.type] || '子'}${col(move.fc)}${action}${target}`;
  }

  getViewportSize() {
    return { width: Math.max(1, window.innerWidth || 1024), height: Math.max(1, window.innerHeight || 768) };
  }

  measurePlayableFrame(w, h) {
    const topBar = document.querySelector('header')?.getBoundingClientRect();
    const bottomBar = document.querySelector('footer')?.getBoundingClientRect();
    const styles = getComputedStyle(this.container);
    const inset = edge => parseFloat(styles.getPropertyValue(`--chess-safe-${edge}`)) || 0;
    const left = Math.min(w * 0.20, inset('left')) + 7;
    const right = w - Math.min(w * 0.20, inset('right')) - 7;
    const top = Math.min(h * 0.38, Math.max(inset('top'), topBar?.height ? topBar.bottom : 0)) + 7;
    const bottom = h - Math.min(h * 0.30, Math.max(inset('bottom'), bottomBar?.height ? h - bottomBar.top : 0)) - 7;
    const aspect = w / h;
    return {
      width: w, height: h, left, right, top, bottom,
      cx: (left + right) * 0.5, cy: (top + bottom) * 0.5,
      fov: aspect < 0.56 ? 48 : (aspect < 0.85 ? 46 : 42),
      boardTargetZ: aspect < 0.85 ? -0.18 : 0.3,
      portraitScale: aspect < 0.85 ? THREE.MathUtils.clamp(0.86 / aspect, 1.0, 1.76) : 1.0
    };
  }

  fitCameraRadius(target, spherical, points, frame = this.playableFrame, margin = 0) {
    if (!frame || !points?.length) return spherical.radius;
    const focal = frame.height / (2 * Math.tan(frame.fov * Math.PI / 360));
    const halfX = Math.max(1, (frame.right - frame.left) * 0.5 - margin) / focal;
    const halfY = Math.max(1, (frame.bottom - frame.top) * 0.5 - margin) / focal;
    const st = Math.sin(spherical.theta), ct = Math.cos(spherical.theta);
    const sp = Math.sin(spherical.phi), cp = Math.cos(spherical.phi);
    let radius = spherical.radius;
    for (const p of points) {
      const x = p.x - target.x, y = p.y - target.y, z = p.z - target.z;
      const cameraX = ct * x - st * z;
      const cameraY = -cp * st * x + sp * y - cp * ct * z;
      const towardCamera = sp * st * x + cp * y + sp * ct * z;
      radius = Math.max(radius, towardCamera + Math.max(0.2, Math.abs(cameraX) / halfX, Math.abs(cameraY) / halfY));
    }
    return radius;
  }

  getNormalCameraRadius(spherical, frame = this.playableFrame) {
    const base = this._viewportCameraPreset === 'top' && frame
      ? (frame.width >= 768 ? 20.5 : 16.5)
      : (this.basePresetRadius || 17.5);
    if (!frame) return base;
    // Includes the highest normal move (cannon capture) at any playable square.
    if (!this._boardFramingPoints) {
      const x = CELL_SIZE * 4 + 0.58;
      const z = CELL_SIZE * 4.5 + 0.58;
      this._boardFramingPoints = [-x, x].flatMap(px => [0, 2.95].flatMap(y => [-z, z].map(pz => ({ x: px, y, z: pz }))));
    }
    return this.fitCameraRadius({ x: 0, y: 0, z: frame.boardTargetZ },
      { ...spherical, radius: base * frame.portraitScale }, this._boardFramingPoints, frame, 4);
  }

  captureViewportCamera() {
    const spherical = { ...this.desiredSpherical };
    const target = this.camTarget.clone();
    const frame = this.playableFrame;
    return {
      spherical, target, frame,
      relativeZoom: spherical.radius / this.getNormalCameraRadius(spherical, frame),
      targetZOffset: target.z - (frame?.boardTargetZ ?? target.z)
    };
  }

  getViewportCameraRestore(saved) {
    if (saved.frame === this.playableFrame) return saved;
    const frame = this.playableFrame;
    const target = saved.target.clone();
    target.z = (frame?.boardTargetZ ?? target.z) + saved.targetZOffset;
    const spherical = { ...saved.spherical };
    spherical.radius = this.getNormalCameraRadius(spherical, frame) * saved.relativeZoom;
    return { spherical, target };
  }

  clampBoardZoom(radius) {
    const baseline = this.getNormalCameraRadius(this.desiredSpherical);
    return THREE.MathUtils.clamp(radius, Math.max(9.5, baseline * 0.52), Math.max(32, baseline * 1.4));
  }

  updateViewportScale(animate = true, resetZoom = false) {
    const { width: w, height: h } = this.getViewportSize();
    const previousFrame = this.playableFrame;
    const measured = this.measurePlayableFrame(w, h);
    const hasNewFrame = !previousFrame || Object.keys(measured).some(key => measured[key] !== previousFrame[key]);
    const inCinematic = Boolean(this._savedCamBeforeVFX);
    const saved = !resetZoom && previousFrame && !inCinematic ? this.captureViewportCamera() : null;
    const frame = hasNewFrame ? measured : previousFrame;
    this.playableFrame = frame;
    this.camera.aspect = w / h;
    this.camera.fov = frame.fov;
    if (this.camera.setViewOffset) this.camera.setViewOffset(w, h, w * 0.5 - frame.cx, h * 0.5 - frame.cy, w, h);
    else this.camera.updateProjectionMatrix();

    if (!inCinematic) {
      if (saved) {
        const restored = this.getViewportCameraRestore(saved);
        this.desiredSpherical.radius = restored.spherical.radius;
        this.camTarget.copy(restored.target);
      } else {
        this.camTarget.z = frame.boardTargetZ;
        this.desiredSpherical.radius = this.getNormalCameraRadius(this.desiredSpherical, frame);
      }
      if (!animate) this.camSpherical.radius = this.desiredSpherical.radius;
    }
    this.applyRenderQuality();
    if (!previousFrame || previousFrame.width !== w || previousFrame.height !== h) this.renderer.setSize(w, h);
    this.boostRenderActivity();
  }

  getInitialLowPowerMode() {
    try {
      const preference = localStorage.getItem('xiangqi-3d-render-mode');
      if (preference === 'low-power' || preference === 'quality') return preference === 'low-power';
    } catch (_) { /* 浏览器可能禁用了本地存储。 */ }
    return window.matchMedia?.('(hover: none) and (pointer: coarse)').matches || false;
  }

  setLowPowerMode(enabled) {
    this.lowPowerMode = enabled;
    try {
      localStorage.setItem('xiangqi-3d-render-mode', enabled ? 'low-power' : 'quality');
    } catch (_) { /* 本次切换仍然生效。 */ }
    this.applyRenderQuality();
    this.updateRenderQualityControl();
    this.boostRenderActivity();
  }

  applyRenderQuality() {
    const pixelRatio = Math.min(window.devicePixelRatio || 1, this.lowPowerMode ? 1.25 : 2);
    if (this.renderer.getPixelRatio() !== pixelRatio) this.renderer.setPixelRatio(pixelRatio);
    const shadow = this.sunLight.shadow;
    const mapSize = Math.min(this.lowPowerMode ? 1024 : 2048, this.renderer.capabilities?.maxTextureSize || 2048);
    if (shadow.mapSize.x !== mapSize || shadow.mapSize.y !== mapSize) {
      shadow.mapSize.set(mapSize, mapSize);
      // Three.js r128 不会自动替换已有的阴影缓冲区。
      shadow.map?.dispose();
      shadow.map = null;
      shadow.needsUpdate = true;
    }
  }

  setupRenderQualityControl() {
    const sceneOptions = document.getElementById('scene-options-list');
    if (!sceneOptions) return;
    const button = document.createElement('button');
    button.id = 'btn-render-quality';
    button.type = 'button';
    button.className = 'md-btn serif-cn render-quality-button';
    button.setAttribute('aria-label', '省电模式');
    const label = document.createElement('span');
    label.textContent = '省电模式';
    this.renderQualityStatus = document.createElement('span');
    this.renderQualityStatus.setAttribute('aria-hidden', 'true');
    button.append(label, this.renderQualityStatus);
    button.addEventListener('click', () => this.setLowPowerMode(!this.lowPowerMode));
    sceneOptions.after(button);
    this.renderQualityButton = button;
    this.updateRenderQualityControl();
  }

  updateRenderQualityControl() {
    if (!this.renderQualityButton) return;
    this.renderQualityButton.setAttribute('aria-pressed', String(this.lowPowerMode));
    this.renderQualityButton.title = this.lowPowerMode ? '切换到精美画质' : '降低画质与静置帧率';
    this.renderQualityStatus.textContent = this.lowPowerMode ? '已开启' : '已关闭';
  }

  initThree() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xddece0);
    this.scene.fog = new THREE.FogExp2(0xddece0, 0.009);

    const { width: w, height: h } = this.getViewportSize();
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 150);

    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch (_) {
      this.renderer = new THREE.WebGLRenderer({ antialias: false });
    }
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputEncoding = THREE.sRGBEncoding;
    this.container.appendChild(this.renderer.domElement);

    this.camTarget = new THREE.Vector3(0, 0, 0.3);
    this.camSpherical = { radius: 17.5, phi: 0.72, theta: 0 };
    this.desiredSpherical = { ...this.camSpherical };
    this.cameraShake = 0;

    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0x5c7c58, 0.66);
    this.hemiLight.position.set(0, 30, 0);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff8eb, 0.86);
    this.sunLight.position.set(12, 22, 14);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 55;
    const d = 16;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);

    const fillLight = new THREE.DirectionalLight(0xfff7e6, 0.24);
    fillLight.position.set(-14, 12, -10);
    this.scene.add(fillLight);

    this.boardGlowLight = null;

    this.basePresetRadius = 17.5;
    this.updateViewportScale(false);
    if (typeof ResizeObserver !== 'undefined') {
      const chrome = [document.querySelector('header'), document.querySelector('footer')];
      this._viewportChromeObserver = new ResizeObserver(() => this.updateViewportScale(true));
      chrome.filter(Boolean).forEach(el => this._viewportChromeObserver.observe(el));
    }
  }


  hideCycleWarningBanner() {
    const banner = document.getElementById('cycle-warning-banner');
    if (banner) {
      banner.dataset.forceHidden = 'true';
      banner.classList.add('hidden');
      banner.classList.remove('flex');
      banner.style.display = 'none';
    }
    if (this.cycleBannerTimer) {
      clearTimeout(this.cycleBannerTimer);
      this.cycleBannerTimer = null;
    }
  }

  updateCycleWarningUI(cycleStatus) {
    const banner = document.getElementById('cycle-warning-banner');
    if (!banner) return;

    if (this.cycleBannerTimer) {
      clearTimeout(this.cycleBannerTimer);
      this.cycleBannerTimer = null;
    }

    if (!cycleStatus || cycleStatus.remainingSteps <= 0) {
      banner.dataset.forceHidden = 'true';
      banner.classList.add('hidden');
      banner.classList.remove('flex');
      banner.style.display = 'none';
      return;
    }

    document.getElementById('cycle-red-tag').textContent = cycleStatus.redInfo.fullLabel;
    document.getElementById('cycle-black-tag').textContent = cycleStatus.blackInfo.fullLabel;
    document.getElementById('cycle-rule-desc').textContent = cycleStatus.ruleExplanation;
    document.getElementById('cycle-countdown-badge').textContent = `余 ${cycleStatus.remainingSteps} 步裁决`;

    delete banner.dataset.forceHidden;
    banner.style.removeProperty('display');
    banner.style.display = 'flex';
    banner.classList.remove('hidden');
    banner.classList.add('flex');

    this.cycleBannerTimer = setTimeout(() => {
      this.hideCycleWarningBanner();
    }, 3500);
  }

  triggerRuleAdjudication(cycleStatus) {
    this.gameOver = true;
    this.isBusy = false;
    this.hideCycleWarningBanner();
    let winnerColor = 'draw';
    let calloutTitle = '双方不变 · 判和';
    if (cycleStatus.verdict === 'RED_LOSE') { winnerColor = BLACK; calloutTitle = '红方长打不变 · 判负'; }
    else if (cycleStatus.verdict === 'BLACK_LOSE') { winnerColor = RED; calloutTitle = '黑方长打不变 · 判负'; }

    const rulePattern = {
      title: calloutTitle,
      stampText: winnerColor === 'draw' ? '握手言和' : '循环判负',
      badge: `循环裁决 · ${cycleStatus.verdictShort}`,
      poem: '“天道有常须变着，执迷不悟判负还。”',
      analysis: cycleStatus.ruleExplanation,
      highlightCoords: [],
      vfxType: 'stalemate_trap'
    };
    this.recordReplayOutcome?.(winnerColor, calloutTitle);
    this.updateRestartButtonLabel();
    this.updateUI(this.engine.isInCheck(this.engine.turn));
    this.sfx.playVictorySeal();
    this.showCenterCallout(calloutTitle, winnerColor === 'draw' ? RED : winnerColor, '循环裁定');
    setTimeout(() => { if (this.gameOver) this.showGameOverModal(winnerColor, rulePattern); }, 1450);
  }

  onTurnFinished(moveMeta = null) {
    const currentTurn = this.engine.turn;
    const inCheck = this.engine.isInCheck(currentTurn);
    const hasMoves = this.engine.hasAnyLegalMove(currentTurn);

    this.updateUI(inCheck);

    if (!hasMoves) {
      const winner = currentTurn === RED ? BLACK : RED;
      let pattern = CheckmateClassifier.classify(this.engine, currentTurn);
      if (this.activeDrillVfxType && winner === RED && this.engine.history.length <= 2) {
        if (pattern.vfxType !== this.activeDrillVfxType && typeof CheckmateClassifier.getMetaByType === 'function') {
          const drillMeta = CheckmateClassifier.getMetaByType(this.activeDrillVfxType);
          if (drillMeta) {
            pattern = {
              ...pattern,
              title: drillMeta.title,
              stampText: drillMeta.stampText,
              subBanner: drillMeta.subBanner,
              badge: drillMeta.badge,
              poem: drillMeta.poem,
              analysis: drillMeta.desc,
              vfxType: drillMeta.vfxType
            };
          }
        }
        this.activeDrillVfxType = null;
      }

      if (this.replayMode) {
        this.replayTrialCheckmated = true;
        this.isBusy = false;
        this.hideCycleWarningBanner();
        this.updateReplayPanelUI?.();
        this.updateTacticalGlowState();
        this.updateUI(inCheck);
        this.showCheckmateHighlights(pattern.highlightCoords);
        this.triggerCheckmateVFX(pattern, winner);
        this.showIllegalMovePrompt({
          icon: 'undo',
          title: `试招绝杀 · ${pattern.title}`,
          message: '当前分支已被绝杀，点击底部「悔棋」可退回继续推演。'
        }, 6000);
        return;
      }

      this.gameOver = true;
      this.isBusy = false;
      this.hideCycleWarningBanner();
      this.recordReplayOutcome?.(winner, pattern.title);
      this.updateRestartButtonLabel();
      this.updateTacticalGlowState();
      this.updateUI(inCheck);
      this.showCheckmateHighlights(pattern.highlightCoords);
      this.triggerCheckmateVFX(pattern, winner, () => {
        if (this.gameOver) this.showGameOverModal(winner, pattern);
      });
      return;
    }

    const cycleStatus = this.engine.analyzeCycleStatus();
    if (cycleStatus) {
      if (cycleStatus.remainingSteps === 0) {
        if (this.replayMode) {
          this.replayTrialCheckmated = true;
          this.isBusy = false;
          this.hideCycleWarningBanner();
          this.updateReplayPanelUI?.();
          this.updateTacticalGlowState();
          this.updateUI(inCheck);
          this.showCenterCallout(`${cycleStatus.verdictShort} · 请悔棋继续`, RED, '复盘裁定');
          this.showIllegalMovePrompt({
            icon: 'undo',
            title: `试招裁决 · ${cycleStatus.verdictShort}`,
            message: `${cycleStatus.ruleExplanation} 请点击「悔棋」退回继续推演。`
          }, 5500);
          return;
        }
        this.triggerRuleAdjudication(cycleStatus);
        return;
      }
      this.updateCycleWarningUI(cycleStatus);
      if (cycleStatus.remainingSteps === cycleStatus.period || cycleStatus.remainingSteps <= 2) {
        this.showIllegalMovePrompt({ icon: 'gavel', title: `循环警告 · 余${cycleStatus.remainingSteps}步`, message: cycleStatus.ruleExplanation }, 2800);
      }
    } else {
      this.hideCycleWarningBanner();
    }

    const attackerColor = currentTurn === RED ? BLACK : RED;
    if (inCheck && moveMeta?.wasCapture) {
      this.sfx.playCheck();
      this.showActionBurstPopup('吃·将', `${moveMeta.moverChar}斩${moveMeta.capturedChar} · 雷霆叫将`, attackerColor, 'capture_check');
    } else if (inCheck) {
      this.sfx.playCheck();
      this.showActionBurstPopup('將軍', moveMeta?.notation ? `${moveMeta.notation} · 威逼九宫` : '兵临城下 · 速解将围', attackerColor, 'check');
    } else if (moveMeta?.wasCapture) {
      this.showActionBurstPopup('吃', `${moveMeta.moverChar}吃${moveMeta.capturedChar} · ${moveMeta.notation}`, attackerColor, 'capture');
    }

    const shouldAITakeTurn = !this.replayMode
      ? (this.gameMode !== 'pvp' && currentTurn === BLACK && !this.gameOver)
      : (this.replayBranchActive && this.gameMode !== 'pvp' && !this.replayTrialCheckmated && currentTurn !== (this.replayHumanColor || RED));

    if (shouldAITakeTurn) {
      this.isBusy = true;
      const aiBadge = document.getElementById('ai-thinking');
      const aiLabel = document.getElementById('ai-thinking-label');
      aiBadge?.classList.remove('hidden');
      aiBadge?.classList.add('inline-flex');
      if (aiLabel) aiLabel.textContent = this.gameMode === 'inferno' ? '宗师推演…' : 'AI 推演…';

      this.requestAIMove(currentTurn, this.gameMode, (result) => {
        aiBadge?.classList.add('hidden');
        aiBadge?.classList.remove('inline-flex');
        const stillValid = !this.replayMode
          ? !this.gameOver
          : (this.replayMode && this.replayBranchActive && !this.replayTrialCheckmated);
        const aiMove = stillValid ? this.resolveCurrentAIMove(result) : null;
        if (aiMove) {
          this.executeMoveAnimated(aiMove);
        } else {
          this.isBusy = false;
          this.updateUI(this.engine.isInCheck(this.engine.turn));
        }
      });
    } else {
      this.isBusy = false;
      this.updateUI(inCheck);
    }
  }

  handleBoardClick(clientX, clientY) {
    if (this.onlineRole && !this.isOnlineInRoom()) return;
    if (window.innerWidth < 1024 && !this.capturedTrayCollapsed) {
      this.capturedTrayCollapsed = true;
      this.syncCapturedTrayVisibility();
    }

    if (this.isBusy || (!this.replayMode && this.gameOver && !this.endgameEditor)) return;
    if (this.replayMode) {
      this.stopReplayAutoPlay?.();
      if (this.replayTrialCheckmated) {
        this.showIllegalMovePrompt({
          icon: 'undo',
          title: '当前分支已绝杀',
          message: '请点击底部「悔棋」退回上一步，继续尝试其他着法。'
        }, 3000);
        return;
      }
    }
    if (!this.endgameEditor && !this.replayMode && this.gameMode !== 'pvp' && this.engine.turn === BLACK) return;
    if (!this.endgameEditor && this.onlineRole && this.engine.turn !== this.onlineRole) return;

    if ((this.checkmateVFXGroup && this.checkmateVFXGroup.children.length > 0) || (this.checkmateHighlightRings && this.checkmateHighlightRings.length > 0)) {
      this.clearCheckmateVFX();
      this.clearCheckmateHighlights();
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    this._mouseVec.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = this._raycaster;
    raycaster.setFromCamera(this._mouseVec, this.camera);

    if (this.selectedSquare && this.moveIndicators.length > 0) {
      const hitTargets = [];
      for (let i = 0; i < this.moveIndicators.length; i++) {
        const children = this.moveIndicators[i].children;
        for (let j = 0; j < children.length; j++) {
          const ch = children[j];
          if (ch.userData && (ch.userData.isMoveTarget || ch.userData.isForbiddenTarget)) hitTargets.push(ch);
        }
      }
      const moveHits = raycaster.intersectObjects(hitTargets, false);
      if (moveHits.length > 0) {
        const hitData = moveHits[0].object.userData;
        if (hitData.isMoveTarget) {
          this.clearIllegalWarningRings();
          if (this.replayMode) {
            this.replayHumanColor = this.engine.turn;
            this.prepareReplayBranchAtCurrentStep?.(this.engine.turn);
          }
          this.executeMoveAnimated(hitData.move);
          return;
        } else if (hitData.isForbiddenTarget) {
          const diagnosis = this.engine.diagnoseIllegalMove(hitData.move.fr, hitData.move.fc, hitData.move.tr, hitData.move.tc);
          this.showIllegalMovePrompt(diagnosis);
          return;
        }
      }
    }

    const hitPlane = raycaster.ray.intersectPlane(this._boardPlane, this._intersectPt);
    if (hitPlane) {
      const c = Math.round(this._intersectPt.x / CELL_SIZE + 4);
      const r = Math.round(this._intersectPt.z / CELL_SIZE + 4.5);
      if (this.engine.inBounds(r, c)) {
        if (this.endgameEditor) { this.editBoardSquare(r, c); return; }
        const clickedPiece = this.engine.board[r][c];

        if (this.selectedSquare && this.selectedSquare.r === r && this.selectedSquare.c === c) {
          if (clickedPiece) this.sfx.playMove(clickedPiece.color, clickedPiece.type);
          this.selectedSquare = null;
          this.legalMovesForSelected = [];
          this.clearLegalMoveIndicators();
          this.updateTacticalGlowState();
          return;
        }

        if (clickedPiece && clickedPiece.color === this.engine.turn) {
          this.clearIllegalWarningRings();
          this.sfx.playPickUp(clickedPiece.color, false);
          this.selectedSquare = { r, c };
          const cache = this.engine._ensureTacticalCache?.(this.engine.turn, this.engine.board);
          this.legalMovesForSelected = cache
            ? (cache.legalMovesBySq.get(r * 9 + c) || [])
            : this.engine.getLegalMoves(r, c);
          this.showLegalMoveIndicators(r, c, this.legalMovesForSelected);
          return;
        }

        if (this.selectedSquare) {
          const matchingMove = this.legalMovesForSelected.find(m => m.tr === r && m.tc === c);
          if (matchingMove) {
            this.clearIllegalWarningRings();
            if (this.replayMode) {
              this.replayHumanColor = this.engine.turn;
              this.prepareReplayBranchAtCurrentStep?.(this.engine.turn);
            }
            this.executeMoveAnimated(matchingMove);
            return;
          }
          const diagnosis = this.engine.diagnoseIllegalMove(this.selectedSquare.r, this.selectedSquare.c, r, c);
          this.showIllegalMovePrompt(diagnosis);
          return;
        }
      }
    }

    if (this.selectedSquare) {
      const prevPiece = this.engine.board[this.selectedSquare.r]?.[this.selectedSquare.c];
      if (prevPiece) this.sfx.playMove(prevPiece.color, prevPiece.type);
    }
    this.selectedSquare = null;
    this.legalMovesForSelected = [];
    this.clearLegalMoveIndicators();
    this.updateTacticalGlowState();
  }

  setupControlsAndEvents() {
    const dom = this.renderer.domElement;
    const activePointers = new Map();
    let primaryDownPos = { x: 0, y: 0 };
    let primaryDownTime = 0;
    let maxMoveDistance = 0;
    let lastPinchDist = 0;
    let hadMultiTouch = false;

    const getPinchDistance = () => {
      const pts = Array.from(activePointers.values());
      return pts.length < 2 ? 0 : Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    };

    dom.addEventListener('contextmenu', e => e.preventDefault());
    dom.addEventListener('pointerdown', e => {
      if (this._savedCamBeforeVFX) return;
      this.sfx.init();
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this._boardPointerActive = true;
      this.boostRenderActivity();
      if (activePointers.size === 1) {
        primaryDownPos = { x: e.clientX, y: e.clientY };
        primaryDownTime = performance.now();
        maxMoveDistance = 0;
        hadMultiTouch = false;
      } else if (activePointers.size === 2) {
        hadMultiTouch = true;
        lastPinchDist = getPinchDistance();
      }
    });

    window.addEventListener('pointermove', e => {
      if (this._savedCamBeforeVFX) return;
      if (!activePointers.has(e.pointerId)) return;
      const prev = activePointers.get(e.pointerId);
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointers.size === 1 && !hadMultiTouch) {
        maxMoveDistance = Math.max(maxMoveDistance, Math.hypot(e.clientX - primaryDownPos.x, e.clientY - primaryDownPos.y));
        const isTouch = e.pointerType === 'touch';
        if (maxMoveDistance > (isTouch ? 6 : 2)) {
          const rotSpeed = isTouch ? 0.0085 : 0.007;
          this.desiredSpherical.theta -= dx * rotSpeed;
          this.desiredSpherical.phi = THREE.MathUtils.clamp(this.desiredSpherical.phi - dy * (rotSpeed * 0.85), 0.12, 1.28);
        }
      } else if (activePointers.size === 2) {
        const curDist = getPinchDistance();
        if (lastPinchDist > 0 && curDist > 0) {
          this.desiredSpherical.radius = this.clampBoardZoom(this.desiredSpherical.radius + (lastPinchDist - curDist) * 0.045);
        }
        lastPinchDist = curDist;
      }
    }, { passive: true });

    const onPointerEnd = e => {
      if (!activePointers.has(e.pointerId)) return;
      activePointers.delete(e.pointerId);
      this._boardPointerActive = activePointers.size > 0;
      this.boostRenderActivity();
      if (activePointers.size < 2) lastPinchDist = 0;
      if (activePointers.size === 0 && !hadMultiTouch && e.type === 'pointerup') {
        if (maxMoveDistance < (e.pointerType === 'touch' ? 14 : 6) && performance.now() - primaryDownTime < 550) {
          this.handleBoardClick(e.clientX, e.clientY);
        }
      }
    };

    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
    const clearPointers = () => {
      activePointers.clear();
      lastPinchDist = 0;
      this._boardPointerActive = false;
    };
    window.addEventListener('blur', clearPointers);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearPointers();
    });
    dom.addEventListener('wheel', e => {
      e.preventDefault();
      if (this._savedCamBeforeVFX) return;
      this.desiredSpherical.radius = this.clampBoardZoom(this.desiredSpherical.radius + e.deltaY * 0.012);
      this.boostRenderActivity();
    }, { passive: false });

    window.addEventListener('resize', () => {
      this.updateViewportScale(true);
      this.syncCapturedTrayVisibility();
    });
  }

  boostRenderActivity() {
    this._renderBoostUntil = performance.now() + 300;
  }

  scheduleRenderFrame() {
    if (!document.hidden && this._renderFrameId === null) {
      this._renderFrameId = requestAnimationFrame(this.animate);
    }
  }

  pauseRenderLoop() {
    if (this._renderFrameId !== null) cancelAnimationFrame(this._renderFrameId);
    this._renderFrameId = null;
    this._lastRenderAt = null;
    this._lastAnimationTickAt = null;
  }

  renderIsActive(timestamp) {
    const from = this.camSpherical;
    const to = this.desiredSpherical;
    return timestamp < this._renderBoostUntil || this._boardPointerActive ||
      this.activeAnimations.length > 0 || this.shatterParticles.length > 0 ||
      this.impactWaves.length > 0 || this.illegalWarningRings.length > 0 ||
      this.checkmateVFXAnimations.length > 0 || this.vfxAtmosphereTimer > 0 ||
      this.cameraShake > 0.005 || Math.abs(from.radius - to.radius) > 0.02 ||
      Math.abs(from.phi - to.phi) > 0.004 || Math.abs(from.theta - to.theta) > 0.004;
  }

  animate(timestamp) {
    this._renderFrameId = null;
    if (document.hidden) return;
    this.scheduleRenderFrame();

    const frameDelta = this._lastRenderAt === null ? 0 : timestamp - this._lastRenderAt;
    const tickDelta = this._lastAnimationTickAt === null ? 0 : timestamp - this._lastAnimationTickAt;
    this._lastAnimationTickAt = timestamp;
    // 省电时只降低闲置帧的频率；镜头、行棋、提示与特效仍随屏幕刷新。
    const lowPowerActive = this.lowPowerMode && this.renderIsActive(timestamp);
    const idleFrameInterval = 1000 / 20 - 1; // 为屏幕刷新留下 1 ms 的误差余量。
    if (this.lowPowerMode && this._lastRenderAt !== null && frameDelta < idleFrameInterval && !lowPowerActive) return;
    this._lastRenderAt = timestamp;
    // 新动作不应在第一帧就补算前面跳过的空闲时间。
    const dt = Math.min((lowPowerActive ? tickDelta : frameDelta) / 1000, 0.1);
    this._renderElapsed += frameDelta / 1000;
    const elapsed = this._renderElapsed;

    const camLerp = this.vfxAtmosphereTimer > 0 ? 0.25 : 0.1;
    this.camSpherical.radius = THREE.MathUtils.lerp(this.camSpherical.radius, this.desiredSpherical.radius, camLerp);
    this.camSpherical.phi = THREE.MathUtils.lerp(this.camSpherical.phi, this.desiredSpherical.phi, camLerp);
    this.camSpherical.theta = THREE.MathUtils.lerp(this.camSpherical.theta, this.desiredSpherical.theta, camLerp);

    const sinPhi = Math.sin(this.camSpherical.phi);
    const camX = this.camTarget.x + this.camSpherical.radius * sinPhi * Math.sin(this.camSpherical.theta);
    const camY = this.camTarget.y + this.camSpherical.radius * Math.cos(this.camSpherical.phi);
    const camZ = this.camTarget.z + this.camSpherical.radius * sinPhi * Math.cos(this.camSpherical.theta);

    if (this.cameraShake > 0.005) {
      const shakeOffset = (Math.random() - 0.5) * this.cameraShake;
      this.camera.position.set(camX + shakeOffset, camY + shakeOffset * 0.7, camZ + shakeOffset);
      this.cameraShake *= 0.84;
    } else {
      this.camera.position.set(camX, camY, camZ);
      this.cameraShake = 0;
    }
    this.camera.lookAt(this.camTarget);

    for (const mesh of this.pieceMeshes.values()) {
      if (this.activeAnimations.some(a => a.mesh === mesh)) continue;
      if (this._activeCheckerMeshes && this._activeCheckerMeshes.some(x => x.mesh === mesh) && this.vfxAtmosphereTimer > 0) continue;
      const ud = mesh.userData;
      if (!ud) continue;
      const { r, c } = ud;
      const isSelected = Boolean(this.selectedSquare && this.selectedSquare.r === r && this.selectedSquare.c === c);

      if (isSelected) {
        mesh.position.y = THREE.MathUtils.lerp(mesh.position.y, 0.36 + Math.sin(elapsed * 5.2) * 0.06, 0.22);
        mesh.rotation.x = Math.sin(elapsed * 4.0) * 0.07;
        mesh.rotation.z = Math.cos(elapsed * 4.0) * 0.07;
      } else {
        if (Math.abs(mesh.position.y) > 0.001) mesh.position.y = THREE.MathUtils.lerp(mesh.position.y, 0, 0.24);
        if (Math.abs(mesh.rotation.x) > 0.001 || Math.abs(mesh.rotation.z) > 0.001) {
          mesh.rotation.x = THREE.MathUtils.lerp(mesh.rotation.x, 0, 0.24);
          mesh.rotation.z = THREE.MathUtils.lerp(mesh.rotation.z, 0, 0.24);
        }
      }
    }

    if (this.selectedRing.visible) {
      const s = 1.0 + Math.sin(elapsed * 4.8) * 0.04;
      this.selectedRing.scale.set(s, s, 1);
      this.selectedRing.rotation.z = elapsed * 0.75;
    }
    if (this.lastFromRing?.visible) {
      this.lastFromRing.rotation.z = -elapsed * 0.35;
    }
    if (this.lastToRing?.visible) {
      const s = 0.98 + Math.sin(elapsed * 3.2) * 0.03;
      this.lastToRing.scale.set(s, s, 1);
      this.lastToRing.rotation.z = elapsed * 0.45;
    }

    for (const ind of this.moveIndicators) {
      const u = ind.userData;
      const ph = u.phase || 0;
      if (u.isCapture) {
        const s = 0.97 + Math.sin(elapsed * 4.8 + ph) * 0.05;
        ind.scale.set(s, 1, s);
        if (u.baseLock) u.baseLock.rotation.z = elapsed * 0.85 + ph;
      } else {
        const s = 0.96 + Math.sin(elapsed * 4.2 + ph) * 0.06;
        ind.scale.set(s, 1, s);
        if (u.lotusDisc) u.lotusDisc.rotation.z = elapsed * 0.65 + ph;
      }
    }

    if (this.impactWaves && this.impactWaves.length > 0) {
      for (let i = this.impactWaves.length - 1; i >= 0; i--) {
        const w = this.impactWaves[i];
        w.age += dt;
        const p = Math.min(1, w.age / w.maxAge);
        if (w.isTrail) {
          w.mesh.material.opacity = (1 - p) * 0.78;
        } else if (w.isSlash) {
          const sc = 0.75 + (1 - Math.pow(1 - p, 3)) * (w.maxScale - 0.75);
          w.mesh.scale.set(sc, sc, 1);
          w.mesh.rotation.z += dt * 4.2;
          w.mesh.material.opacity = (1 - p) * 0.90;
        } else {
          const sc = 0.70 + (1 - Math.pow(1 - p, 2)) * (w.maxScale - 0.70);
          w.mesh.scale.set(sc, sc, 1);
          w.mesh.material.opacity = (1 - p) * 0.82;
        }
        if (p >= 1) {
          this.scene.remove(w.mesh);
          w.mesh.geometry?.dispose?.();
          w.mesh.material?.dispose?.();
          this.impactWaves.splice(i, 1);
        }
      }
    }

    if (this.illegalWarningRings && this.illegalWarningRings.length > 0) {
      for (let i = this.illegalWarningRings.length - 1; i >= 0; i--) {
        const item = this.illegalWarningRings[i];
        item.age += dt;
        const p = Math.min(1, item.age / item.maxAge);
        const s = 0.94 + Math.sin(item.age * 10) * 0.06;
        item.mesh.scale.set(s, s, 1);
        item.mesh.rotation.z += dt * 1.2;
        item.mesh.material.opacity = (1 - p) * 0.88;
        if (p >= 1) {
          this.scene.remove(item.mesh);
          item.mesh.geometry?.dispose?.();
          item.mesh.material?.dispose?.();
          this.illegalWarningRings.splice(i, 1);
        }
      }
    }

    for (let i = this.activeAnimations.length - 1; i >= 0; i--) {
      const anim = this.activeAnimations[i];
      anim.elapsed += dt;
      const t = Math.min(anim.elapsed / anim.duration, 1);
      anim.update(t);
      if (t >= 1) {
        this.activeAnimations.splice(i, 1);
        if (anim.complete) anim.complete();
      }
    }

    if (this.vfxAtmosphereTimer > 0) {
      this.vfxAtmosphereTimer = Math.max(0, this.vfxAtmosphereTimer - dt);
      if (!this._vfxCustomColorGrading) {
        const progress = 1 - (this.vfxAtmosphereTimer / (this.vfxAtmosphereDuration || 3.80));
        let eclipseFactor = 0;
        if (progress < 0.14) eclipseFactor = progress / 0.14;
        else if (progress < 0.76) eclipseFactor = 1;
        else eclipseFactor = 1 - (progress - 0.76) / 0.24;
        const sc = this.getActiveSceneConfig();
        this._tempDayColor.setHex(sc.bgHex || 0xdbe9dc);
        this._tempDayColor.lerp(this._tempNightColor, Math.max(0, Math.min(1, eclipseFactor)) * 0.76);
        this.scene.background.copy(this._tempDayColor);
        if (this.scene.fog) this.scene.fog.color.copy(this._tempDayColor);
        if (this.sunLight) this.sunLight.intensity = THREE.MathUtils.lerp(sc.sunIntensity || 0.88, 0.24, eclipseFactor);
        if (this.hemiLight) this.hemiLight.intensity = THREE.MathUtils.lerp(sc.hemiIntensity || 0.65, 0.22, eclipseFactor);
      }
    }
    for (let i = this.checkmateVFXAnimations.length - 1; i >= 0; i--) {
      const vfx = this.checkmateVFXAnimations[i];
      vfx.elapsed += dt;
      const t = Math.min(vfx.elapsed / vfx.duration, 1);
      vfx.update(t, dt);
      if (t >= 1) this.checkmateVFXAnimations.splice(i, 1);
    }
    if (
      this.vfxAtmosphereDuration > 0 &&
      this.vfxAtmosphereTimer <= 0 &&
      this.checkmateVFXAnimations.length === 0
    ) {
      this.finishCheckmateVFX();
    }
    for (let i = this.shatterParticles.length - 1; i >= 0; i--) {
      const p = this.shatterParticles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.scene.remove(p.mesh);
        p.mesh.geometry?.dispose?.();
        p.mesh.material?.dispose?.();
        this.shatterParticles.splice(i, 1);
        continue;
      }
      p.vy -= 14.5 * dt;
      this._tempVec3.set(p.vx, p.vy, p.vz);
      p.mesh.position.addScaledVector(this._tempVec3, dt);
      if (p.mesh.position.y < 0.04) { p.mesh.position.y = 0.04; p.vy = -p.vy * 0.42; }
      p.mesh.material.opacity = Math.max(0, 1 - p.life / p.maxLife);
    }

    if (this.currentSceneId === 'ancient_battlefield') {
      if (this.battlefieldFlames) {
        this.battlefieldFlames.forEach(f => {
          const sx = 0.92 + Math.sin(elapsed * 9.5 + f.phase) * 0.12;
          const sy = 0.90 + Math.cos(elapsed * 12.0 + f.phase) * 0.18;
          f.outer.scale.set(sx, sy, sx);
          f.inner.scale.set(sy, sx, sy);
          f.group.rotation.y = elapsed * 2.2 + f.phase;
        });
      }
      if (this.battlefieldLights) {
        this.battlefieldLights.forEach(bl => {
          bl.light.intensity = bl.baseIntensity + Math.sin(elapsed * 11.0 + bl.phase) * 0.22;
        });
      }
      if (this.warDrumMallet) {
        this.warDrumMallet.rotation.x = Math.abs(Math.sin(elapsed * 3.6)) * 0.55 - 0.15;
      }
      if (this.warBanners) {
        this.warBanners.forEach(wb => {
          wb.mesh.rotation.y = Math.sin(elapsed * 2.4 + wb.phase) * 0.18;
          wb.mesh.rotation.z = Math.cos(elapsed * 1.9 + wb.phase) * 0.045;
        });
      }
      if (this.battlefieldEmbers) {
        this.battlefieldEmbers.forEach(em => {
          em.sprite.position.y += em.speedY * dt;
          em.sprite.position.x += Math.sin(elapsed * 1.2 + em.phase) * em.speedX * dt;
          em.sprite.position.z += Math.cos(elapsed * 0.9 + em.phase) * 0.35 * dt;
          const flicker = 0.55 + 0.45 * Math.sin(elapsed * 6.5 + em.phase);
          em.sprite.material.opacity = flicker;
          if (em.sprite.position.y > 9.5) {
            em.sprite.position.y = -3.8;
            em.sprite.position.x = (Math.random() - 0.5) * 26;
            em.sprite.position.z = (Math.random() - 0.5) * 26;
          }
        });
      }
    } else if (this.currentSceneId === 'imperial_study') {
      if (this.studyLanterns) {
        this.studyLanterns.forEach(lt => {
          lt.group.position.y = lt.baseY + Math.sin(elapsed * 1.6 + lt.phase) * 0.14;
          lt.group.rotation.y = elapsed * 0.4 + lt.phase;
          lt.light.intensity = 0.52 + Math.sin(elapsed * 4.2 + lt.phase) * 0.10;
        });
      }
      if (this.studyAstrolabe) {
        this.studyAstrolabe.rotation.z = elapsed * 0.12;
      }
      if (this.studyWaterLanterns) {
        this.studyWaterLanterns.forEach(wl => {
          wl.angle += wl.speed * dt;
          wl.group.position.x = Math.cos(wl.angle) * wl.radius;
          wl.group.position.z = Math.sin(wl.angle) * wl.radius;
          wl.group.position.y = -4.28 + Math.sin(elapsed * 2.2 + wl.phase) * 0.03;
          wl.group.rotation.y = elapsed * 0.5 + wl.phase;
        });
      }
      if (this.studySmokeRings) {
        this.studySmokeRings.forEach(sr => {
          const cycle = (elapsed * 0.42 + sr.baseOffset) % 1.4;
          sr.mesh.position.y = 0.58 + cycle;
          sr.mesh.position.x = -6.35 + Math.sin(elapsed * 1.6 + sr.phase) * 0.08 * cycle;
          const sc = 0.75 + cycle * 1.15;
          sr.mesh.scale.set(sc, sc, 1);
          sr.mesh.material.opacity = Math.max(0, (1 - cycle / 1.4) * 0.34);
        });
      }
      if (this.studyClouds) {
        this.studyClouds.forEach(cl => {
          cl.group.position.x = cl.baseX + Math.sin(elapsed * 0.45 + cl.phase) * 0.45;
          cl.group.position.z = cl.baseZ + Math.cos(elapsed * 0.38 + cl.phase) * 0.35;
        });
      }
      if (this.studyStardust) {
        this.studyStardust.forEach(sd => {
          sd.sprite.position.y += sd.speedY * dt;
          sd.sprite.position.x += Math.sin(elapsed * 0.9 + sd.phase) * sd.speedX * dt;
          sd.sprite.material.opacity = 0.42 + 0.38 * Math.sin(elapsed * 4.5 + sd.phase);
          if (sd.sprite.position.y > 9.5) {
            sd.sprite.position.y = -3.2;
          }
        });
      }
    } else {
      this.trees.forEach(t => {
        t.group.rotation.z = Math.sin(elapsed * 1.2 + t.phase) * 0.035;
        t.group.rotation.x = Math.cos(elapsed * 0.9 + t.phase) * 0.025;
      });
      if (this.koiFishList) {
        this.koiFishList.forEach(koi => {
          koi.angle += koi.speed * dt;
          const kx = Math.cos(koi.angle) * koi.radius;
          const kz = Math.sin(koi.angle) * koi.radius;
          koi.group.position.set(kx, -4.25 + Math.sin(elapsed * 2.5 + koi.phase) * 0.03, kz);
          koi.group.rotation.y = -koi.angle + Math.PI;
          if (koi.tail) koi.tail.rotation.y = Math.sin(elapsed * 10.0 + koi.phase) * 0.35;
        });
      }
      if (this.incenseSmokeRings) {
        this.incenseSmokeRings.forEach(sr => {
          const cycle = (elapsed * 0.45 + sr.baseOffset) % 1.4;
          sr.mesh.position.y = 0.68 + cycle;
          sr.mesh.position.x = Math.sin(elapsed * 1.8 + sr.phase) * 0.08 * cycle;
          const sc = 0.8 + cycle * 1.1;
          sr.mesh.scale.set(sc, sc, 1);
          sr.mesh.material.opacity = Math.max(0, (1 - cycle / 1.4) * 0.38);
        });
      }

      this.breezeParticles.forEach(bp => {
        bp.mesh.position.y -= bp.speedY * dt;
        bp.mesh.position.x += Math.sin(elapsed * 0.8 + bp.phase) * bp.speedX * dt;
        bp.mesh.position.z += Math.cos(elapsed * 0.6 + bp.phase) * 0.3 * dt;
        bp.mesh.rotation.x += dt * 1.2;
        bp.mesh.rotation.y += dt * 0.9;

        if (bp.mesh.position.y < -3.5) {
          bp.mesh.position.y = 9.5;
          bp.mesh.position.x = (Math.random() - 0.5) * 26;
          bp.mesh.position.z = (Math.random() - 0.5) * 26;
        }
      });
    }

    this.renderer.render(this.scene, this.camera);
  }

  updateRestartButtonLabel() {
    const restartLabel = document.getElementById('restart-label');
    const restartIcon = document.getElementById('restart-icon');
    if (!restartLabel) return;

    const inRoom = Boolean(this.onlineRole);
    if (this.gameOver) {
      restartLabel.textContent = '再来一局';
      if (restartIcon) restartIcon.textContent = 'replay';
    } else if (inRoom) {
      restartLabel.textContent = '重新对局';
      if (restartIcon) restartIcon.textContent = 'restart_alt';
    } else if (this.customEndgameSnapshot) {
      restartLabel.textContent = '重置残局';
      if (restartIcon) restartIcon.textContent = 'restart_alt';
    } else {
      restartLabel.textContent = '新局';
      if (restartIcon) restartIcon.textContent = 'restart_alt';
    }
  }

  renderGroupedCapturedChips(piecesList, chipClass) {
    if (!piecesList || piecesList.length === 0) return '';
    const order = { r: 1, n: 2, c: 3, b: 4, a: 5, p: 6, hidden: 7, k: 0 };
    const grouped = new Map();
    for (const p of piecesList) {
      if (p.isHidden) {
        const key = 'hidden_dark';
        if (!grouped.has(key)) {
          grouped.set(key, { char: '暗', type: 'hidden', isHidden: true, count: 0 });
        }
        grouped.get(key).count++;
      } else {
        const key = p.type || p.char;
        if (!grouped.has(key)) {
          grouped.set(key, { char: p.char, type: p.type, isHidden: false, count: 0 });
        }
        grouped.get(key).count++;
      }
    }
    const sorted = Array.from(grouped.values()).sort((a, b) => (order[a.type] ?? 9) - (order[b.type] ?? 9));
    return sorted.map(item => {
      const badge = item.count > 1 ? `<em class="chip-count-badge">×${item.count}</em>` : '';
      if (item.isHidden) {
        return `<span class="captured-chip ${chipClass} chip-hidden-back serif-cn" title="暗子（背面朝上）"><span class="chip-back-emblem"></span>${badge}</span>`;
      }
      return `<span class="captured-chip ${chipClass} serif-cn">${item.char}${badge}</span>`;
    }).join('');
  }

  syncCapturedTrayVisibility() {
    const hasRedCaptures = this.engine.capturedBlack.length > 0;
    const hasBlackCaptures = this.engine.capturedRed.length > 0;
    const hasAny = hasRedCaptures || hasBlackCaptures;

    const toggleBtn = document.getElementById('captured-toggle');
    const contentEl = document.getElementById('captured-content');
    const redCard = document.getElementById('captured-red-card');
    const blackCard = document.getElementById('captured-black-card');
    const capturedRow = document.getElementById('captured-row');

    if (toggleBtn) {
      toggleBtn.classList.toggle('hidden', !hasAny);
      const arrow = this.capturedTrayCollapsed ? '▶' : '▼';
      toggleBtn.innerHTML = `<span class="serif-cn">战果</span> <span class="text-red-700">红${this.engine.capturedBlack.length}</span>·<span class="text-slate-900">黑${this.engine.capturedRed.length}</span> ${arrow}`;
    }

    if (redCard) redCard.classList.toggle('hidden', !hasRedCaptures);
    if (blackCard) blackCard.classList.toggle('hidden', !hasBlackCaptures);

    if (capturedRow) {
      capturedRow.classList.toggle('hidden', !hasAny || this.capturedTrayCollapsed);
    }
    if (contentEl) {
      contentEl.classList.toggle('hidden', this.capturedTrayCollapsed);
    }
  }

  updateUI(inCheck = false) {
    const turnDot = document.getElementById('turn-dot');
    const turnText = document.getElementById('turn-text');
    const checkBadge = document.getElementById('check-badge');
    const btnUndo = document.getElementById('btn-undo');
    const btnHint = document.getElementById('btn-hint');
    const btnDraw = document.getElementById('btn-offer-draw');
    const btnResign = document.getElementById('btn-resign');

    if (this.replayMode && this.replayTrialCheckmated) {
      turnDot.className = 'w-2.5 h-2.5 rounded-full bg-red-600 ring-4 ring-red-600/30 animate-ping';
      turnText.className = 'serif-cn font-bold text-xs text-red-700';
      turnText.textContent = '试招被杀 · 点悔棋继续';
    } else if (this.gameOver && !this.replayMode) {
      turnDot.className = 'w-2.5 h-2.5 rounded-full bg-amber-600 ring-4 ring-amber-600/20';
      turnText.className = 'serif-cn font-bold text-xs text-amber-900';
      turnText.textContent = this.endgameReasonText || '终局盘面';
    } else if (this.engine.turn === RED) {
      turnDot.className = 'w-2.5 h-2.5 rounded-full bg-red-600 ring-4 ring-red-600/20';
      turnText.className = 'serif-cn font-bold text-xs text-red-800';
      const isAIOppInReplay = this.replayMode && this.replayBranchActive && this.gameMode !== 'pvp' && this.replayHumanColor === BLACK;
      turnText.textContent = this.replayMode ? (isAIOppInReplay ? '复盘 · 红方AI' : '复盘 · 红方') : '红方行棋';
    } else {
      turnDot.className = 'w-2.5 h-2.5 rounded-full bg-slate-900 ring-4 ring-slate-900/20';
      turnText.className = 'serif-cn font-bold text-xs text-slate-900';
      const modeLabels = { pvp: '黑方行棋', easy: '简单AI', hard: '困难AI', inferno: '宗师AI' };
      const isAIOppInReplay = this.replayMode && this.replayBranchActive && this.gameMode !== 'pvp' && (this.replayHumanColor || RED) === RED;
      turnText.textContent = this.replayMode ? (isAIOppInReplay ? `复盘 · ${modeLabels[this.gameMode] || 'AI'}` : '复盘 · 黑方') : (modeLabels[this.gameMode] || 'AI');
    }

    if (inCheck && (!this.gameOver || this.replayMode)) {
      checkBadge.classList.remove('hidden');
      checkBadge.classList.add('flex');
    } else {
      checkBadge.classList.add('hidden');
      checkBadge.classList.remove('flex');
    }

    const variantBadgeEl = document.getElementById('variant-mode-badge');
    if (variantBadgeEl) {
      const isJieqi = this.engine.variantMode === 'jieqi';
      variantBadgeEl.textContent = isJieqi ? '揭棋' : '象棋';
      variantBadgeEl.className = isJieqi
        ? 'inline-block cursor-pointer serif-cn text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-600/15 text-amber-900 border border-amber-600/30'
        : 'inline-block cursor-pointer serif-cn text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-800/10 text-red-900 border border-red-800/20';
    }

    const isOnline = Boolean(this.onlineRole && (this.isOnlineConnected || this.conn?.open));
    ['mode-pvp', 'mode-easy', 'mode-hard', 'mode-inferno'].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.toggleAttribute('disabled', Boolean(this.onlineRole || this.endgameEditor || this._savedCamBeforeVFX));
      btn.setAttribute('aria-pressed', String(id === 'mode-' + this.gameMode));
    });

    btnDraw?.classList.toggle('hidden', !isOnline);
    btnResign?.classList.toggle('hidden', !isOnline);

    ['btn-endgame-editor', 'btn-vfx-panel', 'btn-standard-new-game', 'variant-mode-badge'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.disabled = Boolean(this.onlineRole);
        el.classList.toggle('opacity-45', Boolean(this.onlineRole));
        el.classList.toggle('cursor-not-allowed', Boolean(this.onlineRole));
        el.title = this.onlineRole ? '请先退出联机房间' : (id === 'variant-mode-badge' || id === 'btn-standard-new-game' ? '切换棋制：象棋或揭棋' : '');
      }
    });

    if (btnUndo) {
      if (this.replayMode) {
        btnUndo.disabled = this.isBusy || (this.replayStepIndex || 0) <= 0;
        btnUndo.classList.toggle('ring-2', Boolean(this.replayTrialCheckmated));
        btnUndo.classList.toggle('ring-amber-500', Boolean(this.replayTrialCheckmated));
        btnUndo.classList.toggle('bg-amber-100', Boolean(this.replayTrialCheckmated));
      } else {
        btnUndo.disabled = this.engine.history.length === 0 || this.isBusy || this.gameOver || Boolean(this.pendingUndoRequest);
        btnUndo.classList.remove('ring-2', 'ring-amber-500', 'bg-amber-100');
      }
    }
    if (btnHint) {
      if (this.replayMode) {
        btnHint.disabled = this.isBusy || Boolean(this.replayTrialCheckmated) || Boolean(this.onlineRole);
      } else {
        btnHint.disabled = this.isBusy || this.endgameEditor || this.gameOver || (this.gameMode !== 'pvp' && this.engine.turn !== RED) || Boolean(this.onlineRole);
      }
    }
    if (btnDraw) {
      btnDraw.disabled = !isOnline || this.isBusy || this.gameOver || this.replayMode;
    }
    if (btnResign) {
      btnResign.disabled = !isOnline || this.isBusy || this.gameOver || this.replayMode;
    }

    this.updateRestartButtonLabel();

    const redTray = document.getElementById('captured-by-red');
    const blackTray = document.getElementById('captured-by-black');
    const redCountEl = document.getElementById('captured-red-count');
    const blackCountEl = document.getElementById('captured-black-count');

    const hasRedCaptures = this.engine.capturedBlack.length > 0;
    const hasBlackCaptures = this.engine.capturedRed.length > 0;

    if (redCountEl) redCountEl.textContent = `${this.engine.capturedBlack.length}子`;
    if (blackCountEl) blackCountEl.textContent = `${this.engine.capturedRed.length}子`;

    if (redTray) {
      redTray.innerHTML = hasRedCaptures
        ? this.renderGroupedCapturedChips(this.engine.capturedBlack, 'chip-obsidian')
        : '';
    }
    if (blackTray) {
      blackTray.innerHTML = hasBlackCaptures
        ? this.renderGroupedCapturedChips(this.engine.capturedRed, 'chip-ivory')
        : '';
    }

    this.syncCapturedTrayVisibility();
  }

  toggleCapturedTray() {
    this.sfx.playSelect();
    this.capturedTrayCollapsed = !this.capturedTrayCollapsed;
    this.syncCapturedTrayVisibility();
  }

  showCenterCallout(text, color = RED, badgeLabel = '') {
    const container = document.getElementById('center-callout');
    const inner = document.getElementById('center-callout-inner');
    const textEl = document.getElementById('center-callout-text');
    const badgeEl = document.getElementById('center-callout-badge');
    if (!container || !inner) return;

    if (textEl) {
      textEl.textContent = text;
    } else {
      inner.textContent = text;
    }
    if (badgeEl) {
      const autoBadge = badgeLabel || (text.includes('支招') || text.includes('进') || text.includes('平') || text.includes('退') ? '锦囊妙手' : '雅集通告');
      badgeEl.textContent = autoBadge;
    }

    inner.dataset.theme = color === BLACK ? 'black' : 'red';
    container.classList.remove('hidden', 'callout-animate');
    void container.offsetWidth;
    container.classList.add('callout-animate');
    if (this.calloutHideTimer) clearTimeout(this.calloutHideTimer);
    this.calloutHideTimer = setTimeout(() => container.classList.add('hidden'), 1750);
  }

  showGameOverModal(winnerColor, pattern) {
    const modal = document.getElementById('gameover-modal');
    const icon = document.getElementById('winner-icon');
    const title = document.getElementById('winner-title');
    const subtitle = document.getElementById('winner-subtitle');
    const badgeText = document.getElementById('checkmate-badge-text');
    const poemEl = document.getElementById('checkmate-poem');
    const descEl = document.getElementById('winner-desc');
    const btnReplayVfx = document.getElementById('btn-modal-replay-vfx');

    const rounds = Math.max(1, Math.ceil(this.engine.history.length / 2));
    if (winnerColor === 'draw') {
      icon.textContent = '和';
      icon.className = 'w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-600 to-amber-800 text-amber-50 flex items-center justify-center serif-cn text-2xl font-black shadow-lg ring-2 ring-amber-300/60 shrink-0';
      subtitle.textContent = `握手言和 · 共 ${rounds} 回合`;
    } else if (winnerColor === RED) {
      icon.textContent = '帥';
      icon.className = 'w-14 h-14 rounded-2xl bg-gradient-to-br from-red-700 to-amber-800 text-amber-50 flex items-center justify-center serif-cn text-2xl font-black shadow-lg ring-2 ring-amber-300/60 shrink-0';
      subtitle.className = 'serif-cn text-xs font-bold text-red-800 mt-0.5';
      subtitle.textContent = `红方（白玉）胜 · 第 ${rounds} 回合终局`;
    } else {
      icon.textContent = '將';
      icon.className = 'w-14 h-14 rounded-2xl bg-gradient-to-br from-slate-800 via-slate-950 to-black text-amber-300 flex items-center justify-center serif-cn text-2xl font-black shadow-lg ring-2 ring-amber-400/60 shrink-0';
      subtitle.className = 'serif-cn text-xs font-bold text-slate-900 mt-0.5';
      subtitle.textContent = `黑方（黑曜石）胜 · 第 ${rounds} 回合终局`;
    }

    title.textContent = pattern.title || '绝杀获胜';
    badgeText.textContent = pattern.badge || '古谱绝杀判定';
    poemEl.textContent = pattern.poem || '“运筹帷幄决千里，一着绝杀定乾坤。”';
    descEl.textContent = pattern.analysis || '精彩对局！';

    if (btnReplayVfx) {
      btnReplayVfx.classList.toggle('hidden', Boolean(pattern.isDrawOrResign));
    }

    this.updateRestartButtonLabel();
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  closeModalOnly() {
    document.getElementById('gameover-modal')?.classList.add('hidden');
    document.getElementById('gameover-modal')?.classList.remove('flex');
    this.updateRestartButtonLabel();
  }

  // Only user entry points ask for consent. Restores, URL loads and negotiated
  // network actions keep their explicit, non-interactive engine paths.
  hasMatchToReplace() {
    return Boolean(this.engine.history.length || this.customEndgameSnapshot || this.endgameEditor ||
      this.replayMode || this.gameOver || this.activeDrillVfxType);
  }

  canChangeLocalMatch() {
    if (this.onlineRole) {
      this.showCenterCallout('请先退出联机房间', this.onlineRole, '对局设置');
      return false;
    }
    const cancellableWork = Boolean(this.activeAIRequest || this.hintMoveTimer != null);
    if ((this.isBusy && !cancellableWork) || this._savedCamBeforeVFX) {
      this.showCenterCallout('请等当前动作结束后再切换', this.engine.turn, '对局设置');
      return false;
    }
    return true;
  }

  confirmMatchChange(title, message, label, apply) {
    if (this.pendingMatchChange) return;
    const dialog = document.getElementById('match-change-dialog');
    // No background hint/AI may advance the board behind the decision.
    const wasPlaying = Boolean(this.replayMode && this.replayAutoTimer);
    const pendingWork = !this.onlineRole && this.isBusy && (this.activeAIRequest || this.hintMoveTimer != null);
    const wasHint = this.activeAIRequest?.payload?.difficulty === 'grandmaster_hint' || this.hintMoveTimer != null;
    if (wasPlaying) this.stopReplayAutoPlay();
    if (pendingWork) {
      this.cancelPendingAIMoves();
      this.clearGrandmasterHint3D?.();
      this.isBusy = false;
    }
    const position = pendingWork ? this.captureAIPosition() : null;
    const restorePlayback = () => {
      if (wasPlaying && this.replayMode && !this.replayAutoTimer) this.toggleReplayAutoPlay();
      if (position && !this.onlineRole && this.isAIPositionCurrent(position)) {
        if (wasHint) this.requestRedGrandmasterMove();
        else this.onTurnFinished();
      }
    };
    if (!dialog || typeof dialog.showModal !== 'function') {
      if (typeof window.confirm === 'function' && window.confirm(title + '\n' + message)) apply();
      else restorePlayback();
      return;
    }
    document.getElementById('match-change-title').textContent = title;
    document.getElementById('match-change-message').textContent = message;
    document.getElementById('match-change-apply').textContent = label;
    this.pendingMatchChange = { apply, cancel: restorePlayback };
    dialog.oncancel = event => { event.preventDefault(); this.resolveMatchChange(false); };
    dialog.onclick = event => {
      if (event.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) this.resolveMatchChange(false);
    };
    dialog.showModal();
    document.getElementById('match-change-cancel')?.focus();
  }

  resolveMatchChange(accepted) {
    const pending = this.pendingMatchChange;
    if (!pending) return;
    this.pendingMatchChange = null;
    const dialog = document.getElementById('match-change-dialog');
    if (dialog?.open) dialog.close();
    if (accepted) return pending.apply();
    pending.cancel();
  }

  requestLocalReplacement(title, label, apply, extra = '') {
    if (!this.canChangeLocalMatch()) return;
    const proceed = () => { if (this.canChangeLocalMatch()) apply(); };
    if (!this.hasMatchToReplace()) return proceed();
    const detail = this.endgameEditor ? '未保存的布阵将丢失，原棋局和棋谱会被替换。' :
      this.replayMode ? '将退出复盘，当前棋局和棋谱会被替换。' :
      '当前盘面和棋谱会被替换，不能通过悔棋恢复。';
    this.confirmMatchChange(title, detail + extra, label, proceed);
  }

  leaveLocalStudy() {
    if (this.endgameEditor) this.exitEndgameEditor(false);
    if (this.replayMode) this.exitReplayMode(true);
  }

  requestGameMode(mode) {
    if (!['pvp', 'easy', 'hard', 'inferno'].includes(mode) || this.pendingMatchChange) return;
    if (this.onlineRole || this.endgameEditor) return;
    if (this.gameMode === mode) return; // preserve even a pending AI calculation
    if (this._savedCamBeforeVFX) return;
    if (this.isBusy) {
      // A thinking opponent may be changed immediately. A moving piece or a
      // requested hint must finish first; never interrupt a partly applied move.
      const isOpponent = this.activeAIRequest && this.activeAIRequest.payload?.difficulty !== 'grandmaster_hint' && !this.endgameEditor && this.gameMode !== 'pvp' &&
        (this.replayMode ? this.replayBranchActive && this.engine.turn !== (this.replayHumanColor || RED) : this.engine.turn === BLACK);
      if (!isOpponent) {
        this.showCenterCallout('请等当前动作结束后再切换', this.engine.turn, '切换对手');
        return;
      }
      this.cancelPendingAIMoves();
      this.isBusy = false;
    }
    this.setGameMode(mode);
  }

  setGameMode(mode) {
    if (!['pvp', 'easy', 'hard', 'inferno'].includes(mode) || this.isBusy || this.endgameEditor || (this.onlineRole && mode !== 'pvp')) return;
    this.gameMode = mode;
    this.updatePiecesOrientation();
    ['pvp', 'easy', 'hard', 'inferno'].forEach(m => {
      const btn = document.getElementById(`mode-${m}`);
      if (!btn) return;
      btn.classList.remove('seg-active', 'seg-inferno-active');
      if (m === mode) btn.classList.add(mode === 'inferno' ? 'seg-inferno-active' : 'seg-active');
    });
    this.sfx.playSelect();
    this.resetTelemetryUI();
    this.updateTacticalGlowState();
    if (this.replayMode) {
      this.updateReplayPanelUI?.();
    }
    const shouldTriggerAI = !this.replayMode
      ? (this.gameMode !== 'pvp' && this.engine.turn === BLACK && !this.gameOver)
      : (this.replayBranchActive && this.gameMode !== 'pvp' && !this.replayTrialCheckmated && this.engine.turn !== (this.replayHumanColor || RED));
    if (shouldTriggerAI) {
      this.onTurnFinished();
    } else {
      this.updateUI(this.engine.isInCheck(this.engine.turn));
    }
  }

  resumeGameIfNeeded(terminalOnly = false) {
    if (this.isBusy || this.gameOver || this.endgameEditor || this.replayMode) return;
    const turn = this.engine.turn;
    const needsAI = !terminalOnly && !this.onlineRole && this.gameMode !== 'pvp' && turn === BLACK;
    if (needsAI || !this.engine.hasAnyLegalMove(turn)) this.onTurnFinished();
  }

  undoMove(isRemoteApproved = false) {
    if (this.replayMode) {
      this.undoMoveInReplay?.();
      return;
    }
    if (this.onlineRole && !this.isOnlineInRoom()) return;
    if (this.isBusy || this.engine.history.length === 0) return;
    if (this.onlineRole && this.conn?.open && !isRemoteApproved) {
      if (this.pendingUndoRequest) return;
      this.pendingUndoRequest = true;
      this.sfx.playSelect();
      try {
        this.conn.send({ type: 'undo_request' });
        this.showCenterCallout('已发送悔棋请求', this.onlineRole);
        this.undoRequestTimeout = setTimeout(() => {
          if (!this.pendingUndoRequest) return;
          this.pendingUndoRequest = false;
          this.showCenterCallout('悔棋请求未获回应', this.onlineRole);
          this.updateUI(this.engine.isInCheck(this.engine.turn));
        }, 15000);
      } catch (_) {
        this.pendingUndoRequest = false;
        this.updateOnlineStatusUI('悔棋发送失败，请检查连接', false);
      }
      this.updateUI(this.engine.isInCheck(this.engine.turn));
      return;
    }
    this.pendingUndoRequest = false;
    clearTimeout(this.undoRequestTimeout);
    this.sfx.playSelect();
    this.gameOver = false;
    this.endgameReasonText = null;
    this.closeModalOnly();
    this.selectedSquare = null;
    this.legalMovesForSelected = [];
    this.clearCheckmateHighlights();
    this.clearCheckmateVFX();
    this.clearAllTransientVFX(false);

    if (!this.onlineRole && this.gameMode !== 'pvp' && this.engine.turn === RED && this.engine.history.length >= 2) {
      this.engine.undoLastMove();
      this.popReplayStep?.();
      this.engine.undoLastMove();
      this.popReplayStep?.();
    } else {
      this.engine.undoLastMove();
      this.popReplayStep?.();
    }
    if (this.engine.history.length === 0) {
      this.resetTelemetryUI();
      this.setLastMoveMarkers(null, null, null, null);
    } else {
      const prevH = this.engine.history[this.engine.history.length - 1];
      if (prevH?.move) {
        this.setLastMoveMarkers(prevH.move.fr, prevH.move.fc, prevH.move.tr, prevH.move.tc);
      }
    }
    this.syncPiecesFromEngine();
    this.updateRestartButtonLabel();
    this.updateUI(this.engine.isInCheck(this.engine.turn));
    this.resumeGameIfNeeded();
  }

  respondUndoRequest(approved) {
    document.getElementById('undo-request-modal')?.classList.add('hidden');
    if (!this.conn?.open) return;
    if (approved) {
      this.conn.send({ type: 'undo_accept' });
      this.undoMove(true);
      this.showCenterCallout('已同意悔棋', this.onlineRole || RED);
    } else {
      this.conn.send({ type: 'undo_reject' });
      this.sfx.playSelect();
    }
  }

  handleRestartButton() {
    if (this.onlineRole) return this.requestRematchOnline(Boolean(this.gameOver));
    if (!this.endgameEditor && !this.replayMode && this.gameOver)
      return this._savedCamBeforeVFX ? undefined : this.handlePlayAgain();
    const reset = () => {
      this.leaveLocalStudy();
      if (this.customEndgameSnapshot) this.replayEndgame();
      else this.restartGame();
    };
    const puzzle = Boolean(this.customEndgameSnapshot);
    this.requestLocalReplacement(puzzle ? '从残局起点重试？' : '重新开局？', puzzle ? '重置残局' : '重新开局', reset);
  }

  handlePlayAgain() {
    if (this.onlineRole) {
      this.requestRematchOnline(true);
      return;
    }
    if (this.customEndgameSnapshot) {
      this.replayEndgame();
    } else {
      this.restartGame();
    }
  }

  openVariantSelectModal() {
    if (!this.canChangeLocalMatch()) return;
    this.sfx.playSelect();
    this.toggleMoreMenu(false);
    this.toggleSceneModal(false);
    this.renderVariantModalOptions();
    this.setPickerVisible('variant-select-modal', true);
  }

  closeVariantSelectModal() {
    this.setPickerVisible('variant-select-modal', false);
  }

  setPickerVisible(id, visible) {
    const popup = document.getElementById(id);
    if (!popup || visible === !popup.classList.contains('hidden')) return;
    if (visible) {
      popup._returnFocus = document.activeElement;
      popup.classList.remove('hidden');
      const buttons = Array.from(popup.querySelectorAll('button:not(:disabled)'));
      (popup.querySelector('button[aria-pressed="true"]') || buttons[0])?.focus({ preventScroll: true });
      popup.onkeydown = event => {
        if (event.key === 'Escape') { event.preventDefault(); this.setPickerVisible(id, false); }
        if (event.key !== 'Tab' || !buttons.length) return;
        const first = buttons[0], last = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      };
    } else {
      popup.classList.add('hidden');
      popup.onkeydown = null;
      const target = popup._returnFocus;
      if (target?.isConnected && target.getClientRects().length) target.focus({ preventScroll: true });
      popup._returnFocus = null;
    }
  }

  renderVariantModalOptions() {
    const container = document.getElementById('variant-options-list');
    if (!container) return;
    const currentVariant = this.engine.variantMode || this.variantMode || 'xiangqi';
    container.innerHTML = this.variantRegistry.map(v => {
      const isCurrent = v.id === currentVariant;
      return `
        <button type="button" aria-pressed="${isCurrent}" onclick="window.gameApp.selectChessVariant('${v.id}')"
          class="md-btn w-full text-left rounded-2xl p-3.5 border-2 transition-all flex items-start gap-3 ${
            isCurrent
              ? 'border-red-700 bg-gradient-to-r from-red-50/95 to-amber-50/95 shadow-md'
              : 'border-amber-200/80 bg-white/90 hover:bg-amber-50/60'
          }">
          <div class="w-10 h-10 rounded-xl ${
            v.id === 'jieqi' ? 'bg-gradient-to-br from-amber-600 to-red-700' : 'bg-gradient-to-br from-red-700 to-slate-950'
          } text-amber-50 flex items-center justify-center shrink-0 shadow-sm serif-cn font-black text-lg">
            ${v.id === 'jieqi' ? '揭' : '象'}
          </div>
          <div class="flex-1 min-w-0">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5">
                <span class="serif-cn font-black text-sm text-slate-900">${v.name}</span>
                <span class="serif-cn text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  v.id === 'jieqi' ? 'bg-amber-100 text-amber-900' : 'bg-red-100 text-red-800'
                }">${v.badge}</span>
              </div>
              <span class="serif-cn text-[11px] font-bold ${isCurrent ? 'text-red-700' : 'text-amber-700'}">
                ${isCurrent ? '✓ 正在使用' : '切换棋制'}
              </span>
            </div>
            <p class="serif-cn text-xs text-slate-600 leading-relaxed mt-1">${v.desc}</p>
          </div>
        </button>
      `;
    }).join('');
    if (this.customEndgameSnapshot || this.endgameEditor || this.replayMode) {
      container.insertAdjacentHTML('beforeend', '<button type="button" class="md-btn w-full border rounded-xl py-2 text-sm font-bold" onclick="window.gameApp.restartStandardGame()">以当前棋制开始标准新局</button>');
    }
  }

  selectChessVariant(variantId) {
    if (!this.canChangeLocalMatch()) return;
    const target = this.variantRegistry.find(v => v.id === variantId);
    if (!target) return;
    if (target.id === (this.engine.variantMode || this.variantMode)) {
      this.closeVariantSelectModal();
      return;
    }
    this.requestLocalReplacement(`切换为${target.name}并开新局？`, '切换并开局', () => {
      this.startStandardVariant(target.id);
      this.showCenterCallout(`已开启${target.name}新局`, RED, '切换棋制');
    });
  }

  startStandardVariant(id) {
    this.leaveLocalStudy();
    this.closeVariantSelectModal();
    this.customEndgameSnapshot = null;
    this.variantMode = id;
    this.activeDrillVfxType = this.activeDrillWinningMove = null;
    this.restartGame();
  }

  toggleSceneModal(forceState) {
    const modal = document.getElementById('scene-select-modal');
    if (!modal) return;
    const willShow = typeof forceState === 'boolean' ? forceState : modal.classList.contains('hidden');
    if (willShow) {
      this.sfx.playSelect();
      this.toggleMoreMenu(false);
      this.closeVariantSelectModal();
      document.getElementById('online-modal')?.classList.add('hidden');
      this.renderSceneModalOptions();
    }
    this.setPickerVisible('scene-select-modal', willShow);
  }

  renderSceneModalOptions() {
    const container = document.getElementById('scene-options-list');
    if (!container) return;
    container.innerHTML = this.sceneRegistry.map(sc => {
      const isCurrent = sc.id === this.currentSceneId;
      const isBattlefield = sc.id === 'ancient_battlefield';
      const isStudy = sc.id === 'imperial_study';
      const activeBorder = isBattlefield
        ? 'border-red-700 bg-gradient-to-r from-amber-50/95 to-red-50/95 shadow-md'
        : (isStudy
            ? 'border-amber-600 bg-gradient-to-r from-amber-50/95 to-purple-50/95 shadow-md'
            : 'border-emerald-700 bg-gradient-to-r from-emerald-50/95 to-teal-50/95 shadow-md');
      const iconBg = isBattlefield
        ? 'bg-gradient-to-br from-red-700 to-amber-700 text-amber-50'
        : (isStudy
            ? 'bg-gradient-to-br from-amber-600 to-purple-900 text-amber-50'
            : 'bg-gradient-to-br from-emerald-700 to-teal-800 text-emerald-50');
      const badgeCls = isBattlefield
        ? 'bg-red-100 text-red-900'
        : (isStudy ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-900');
      const statusCls = isBattlefield ? 'text-red-800' : (isStudy ? 'text-amber-800' : 'text-emerald-800');
      return `
        <button type="button" aria-pressed="${isCurrent}" onclick="window.gameApp.selectSceneFromPicker('${sc.id}')"
          class="md-btn w-full text-left rounded-2xl p-3.5 border-2 transition-all flex items-start gap-3 ${
            isCurrent ? activeBorder : 'border-slate-200 bg-white/90 hover:bg-amber-50/50'
          }">
          <div class="w-10 h-10 rounded-xl ${iconBg} flex items-center justify-center shrink-0 shadow-sm">
            <span class="material-symbols-rounded text-[20px]">${sc.icon || 'park'}</span>
          </div>
          <div class="flex-1 min-w-0">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5">
                <span class="serif-cn font-black text-sm text-slate-900">${sc.name}</span>
                <span class="serif-cn text-[10px] font-bold px-2 py-0.5 rounded-full ${badgeCls}">${sc.badge}</span>
              </div>
              <span class="serif-cn text-[11px] font-bold ${statusCls}">${isCurrent ? '✓ 当前' : '切换 ▶'}</span>
            </div>
            <p class="serif-cn text-xs text-slate-600 leading-relaxed mt-1">${sc.desc}</p>
          </div>
        </button>
      `;
    }).join('');
  }

  selectSceneFromPicker(id) {
    if (id === this.currentSceneId && !this._sceneAfterCheckmateVFX) return this.toggleSceneModal(false);
    this.switchScene(id);
  }

  switchScene(sceneId, announce = true) {
    const sc = this.sceneRegistry.find(s => s.id === sceneId) || this.sceneRegistry[0];
    if (this._savedCamBeforeVFX) {
      this._sceneAfterCheckmateVFX = sc.id;
      this.toggleSceneModal(false);
      this.updateSceneSwitcherLabel(`绝杀演出结束后切换至【${sc.name}】`);
      return;
    }
    this.currentSceneId = sc.id;
    this.ensureSceneEnvironment(sc.id);
    const isPark = sc.id === 'bamboo_park';
    const isBattlefield = sc.id === 'ancient_battlefield';
    const isStudy = sc.id === 'imperial_study';
    this.sfx.playSelect();

    if (this.parkGroup) this.parkGroup.visible = isPark;
    if (this.breezeParticles) {
      this.breezeParticles.forEach(bp => { bp.mesh.visible = isPark; });
    }
    if (this.battlefieldGroup) this.battlefieldGroup.visible = isBattlefield;
    if (this.battlefieldEmbers) {
      this.battlefieldEmbers.forEach(em => { em.sprite.visible = isBattlefield; });
    }
    if (this.studyGroup) this.studyGroup.visible = isStudy;

    if (this.scene) {
      this.scene.background = new THREE.Color(sc.bgHex);
      if (this.scene.fog) {
        this.scene.fog.color.setHex(sc.bgHex);
        this.scene.fog.density = sc.fogDensity || 0.014;
      }
    }
    if (typeof document !== 'undefined' && document.body) {
      document.body.style.background = isBattlefield ? '#432d22' : (isStudy ? '#0d182e' : '#dbe9dc');
    }
    if (this.sunLight) {
      this.sunLight.color.setHex(sc.sunColor || 0xfff6e5);
      this.sunLight.intensity = sc.sunIntensity || 0.54;
    }
    if (this.hemiLight) {
      this.hemiLight.color.setHex(sc.hemiSky || 0xfef9e7);
      this.hemiLight.groundColor.setHex(sc.hemiGround || 0x5c7a58);
      this.hemiLight.intensity = sc.hemiIntensity || 0.30;
    }

    const badgeEl = document.getElementById('scene-badge');
    if (badgeEl) {
      badgeEl.textContent = sc.name;
      badgeEl.className = !isPark
        ? 'hidden md:inline-block cursor-pointer serif-cn text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-800/15 text-amber-950 border border-amber-800/25'
        : 'hidden md:inline-block cursor-pointer serif-cn text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-800/10 text-emerald-900 border border-emerald-800/15';
    }
    this.updateSceneSwitcherLabel();

    this.toggleSceneModal(false);
    if (announce) this.showCenterCallout(`已切换至【${sc.name}】`, RED, '雅集换景');
    this.boostRenderActivity();
  }

  updateSceneSwitcherLabel(label = `切换场景（当前：${this.getActiveSceneConfig().name}）`) {
    const button = document.getElementById('btn-scene-switcher');
    if (!button) return;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.toggleAttribute('data-scene-pending', Boolean(this._sceneAfterCheckmateVFX));
  }

  restartStandardGame() {
    const variant = this.engine.variantMode || this.variantMode || 'xiangqi';
    this.requestLocalReplacement('开始标准新局？', '开始标准新局', () => this.startStandardVariant(variant));
  }

  replayEndgame(isRemote = false) {
    if (!this.customEndgameSnapshot) {
      this.restartGame();
      return;
    }
    this.hideCycleWarningBanner();
    this.hideIllegalMovePrompt();
    this.hideAllActionModals?.();
    this.sfx.playSelect();
    this.cancelPendingAIMoves();
    this.isBusy = false;
    this.activeAnimations = [];
    this.closeModalOnly();
    this.toggleVFXDrawer(false);
    this.gameOver = false;
    this.endgameReasonText = null;
    this.endgameEditor = false;
    this.selectedSquare = null;
    this.legalMovesForSelected = [];
    this.clearCheckmateHighlights();
    this.clearCheckmateVFX();
    this.clearAllTransientVFX(true);
    this.engine.board = this.customEndgameSnapshot.map(row => row.map(p => p ? { ...p } : null));
    this.engine.turn = this.editorFirstTurn || RED;
    this.engine.clearCapturesAndHistory?.();

    this.initReplaySession?.(this.engine.board, this.engine.turn, 'endgame');

    this.syncPiecesFromEngine();
    this.setGameMode(this.onlineRole ? 'pvp' : this.gameMode);
    this.updateRestartButtonLabel();
    this.updateUI(this.engine.isInCheck(this.engine.turn));
    this.resumeGameIfNeeded();
    if (!isRemote && this.isRoomHost && this.isOnlineInRoom()) {
      this.sendOnlineGameState(this.conn, 'sync_board');
    }
  }

  restartGame() {
    this.hideCycleWarningBanner();
    this.hideIllegalMovePrompt();
    this.hideAllActionModals?.();
    this.sfx.playSelect();
    this.cancelPendingAIMoves();
    this.isBusy = false;
    this.activeAnimations = [];
    this.closeModalOnly();
    this.toggleVFXDrawer(false);
    this.gameOver = false;
    this.endgameReasonText = null;
    this.selectedSquare = null;
    this.legalMovesForSelected = [];
    this.clearCheckmateHighlights();
    this.clearCheckmateVFX();
    this.clearAllTransientVFX(true);
    this.engine.reset(this.variantMode || 'xiangqi');

    this.initReplaySession?.(this.engine.board, this.engine.turn, 'standard');

    this.resetTelemetryUI();
    this.syncPiecesFromEngine();
    this.updateRestartButtonLabel();
    this.updateUI(this.engine.isInCheck(this.engine.turn));
  }

  cycleCameraPreset() {
    if (this._savedCamBeforeVFX) return;
    const order = ['red', 'top', 'orbit'];
    const labels = { red: '正视', top: '俯视', orbit: '环绕' };
    const icons = { red: 'visibility', top: 'grid_on', orbit: '3d_rotation' };
    this.currentCamPreset = order[(order.indexOf(this.currentCamPreset || 'red') + 1) % order.length];
    this.setCameraPreset(this.currentCamPreset);

    document.getElementById('cam-cycle-label').textContent = labels[this.currentCamPreset];
    document.getElementById('cam-cycle-icon').textContent = icons[this.currentCamPreset];
  }

  setCameraPreset(preset) {
    if (this._savedCamBeforeVFX) return;
    this.sfx.playSelect();
    this._viewportCameraPreset = preset;
    const baseTheta = this.onlineRole === BLACK ? Math.PI : 0;
    if (preset === 'red') {
      this.basePresetRadius = 17.5;
      this.desiredSpherical = { radius: 17.5, phi: 0.72, theta: baseTheta };
    } else if (preset === 'top') {
      const topRadius = window.innerWidth >= 768 ? 20.5 : 16.5;
      this.basePresetRadius = topRadius;
      this.desiredSpherical = { radius: topRadius, phi: 0.14, theta: baseTheta };
    } else if (preset === 'orbit') {
      this.basePresetRadius = 20.5;
      this.desiredSpherical = { radius: 20.5, phi: 0.85, theta: baseTheta + 0.65 };
    }
    this.updateViewportScale(true, true);
  }

  checkURLParams() {
    const params = new URLSearchParams(window.location.search);
    const fen = params.get('fen');
    const room = params.get('room');
    const replay = params.get('replay');
    const mode = params.get('mode');

    if (replay) {
      setTimeout(() => {
        if (!this.loadSharedReplayFromParam?.(replay) && fen) {
          if (this.loadBoardFromFEN(fen)) this.resumeGameIfNeeded();
        }
      }, 120);
      return;
    }

    if (fen && this.loadBoardFromFEN(fen, room ? { adjudicate: false } : {})) {
      if (!room && ['pvp', 'easy', 'hard', 'inferno'].includes(mode)) {
        this.setGameMode(mode);
      } else if (!room) {
        this.resumeGameIfNeeded();
      }
    }
    if (room) {
      this.onlineRole = BLACK;
      this.updateRestartButtonLabel();
      setTimeout(() => this.joinOnlineRoom(room.trim().toUpperCase()), 250);
    }
  }

  toggleSound() {
    this.sfx.enabled = !this.sfx.enabled;
    document.getElementById('icon-sound').textContent = this.sfx.enabled ? 'volume_up' : 'volume_off';
    if (this.sfx.enabled) this.sfx.playSelect();
  }
}

