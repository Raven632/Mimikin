const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cg = require('./galleryCodeCg.js');

// Маленькая система CG той же формы, что у Micoomer: таблица слоёв, позы, класс позы, помощники setCG/toggleCG,
// переопределение pluginCommand. Знак § — обратная кавычка, @{ — «${» (чтобы не мешали шаблонам самого теста)
const un = (s) => s.replace(/§/g, '`').replace(/@\{/g, '${');

const CODE = un(`
var $gameTemp_unused=0;let $CG1=new CG_1;let $CG9=new CG_9;const CG_LAYER=[];
CG_LAYER[1]={body:{id:110,layer:1},face:{id:111,layer:2},move:{id:112,layer:3}};
CG_LAYER[9]={body:{id:110,layer:1}};
function CG_1(){}
CG_1.prototype.setup=function(t,e){this._layerDB=CG_LAYER[1];this._actor=t;this._path=e;this._head=1;this._face=1;this._sw={move:0};this._size=t.capesize||0;this._dark=$gameSystem.sys_darkMode()&&t.isDarkMode();this._pets=t.proxyPets();this.preload(e)};
CG_1.prototype.preload=async function(e){let i=[];for(let t=1;t<=3;t++){i.push(e+§@{t}§)}await Promise.all(i.map(preloadCG));this.initCG(e)};
CG_1.prototype.initCG=function(t){setCG(this._layerDB.body.id,§@{t}@{this._layerDB.body.layer}_@{this._head}_@{this._size}§,255);setCG(this._layerDB.face.id,§@{t}@{this._layerDB.face.layer}_@{this._face}§);setCG(this._layerDB.move.id,§@{t}@{this._layerDB.move.layer}_@{this._pets}@{this._dark?"D":""}§,0);$CGi._currentActiveCGid=1};
CG_1.prototype.changePart=function(t,e,i){var a;switch(e){case this._layerDB.face.layer:if(i)this._face=i;a=§@{this._path}@{e}_@{this._face}§;break;case this._layerDB.body.layer:a=§@{this._path}@{e}_@{this._head}_@{this._size}§;break}if(a)setCG(t,a,255)};
CG_1.prototype.changeHead=function(t){if(t)this._head=t;this.changePart(this._layerDB.body.id,this._layerDB.body.layer);if(this._head===2){toggleCG(this._layerDB.face.id,0)}this.changePart(this._layerDB.face.id,this._layerDB.face.layer)};
CG_1.prototype.changeSw=function(t,e,i){if(i)this._sw[e]=i;else this._sw[e]=this._sw[e]==0?255:0;toggleCG(t,this._sw[e])};
function CG_9(){}
CG_9.prototype.setup=function(t,e){while(true){}};
function setCG(t,e,i=255,a=false,r=0){const s=$gameScreen.picture(t);if(s){s._name=e;s._opacity=i}else{const n=a?-100:100;$gameScreen.showPicture(t,e,1,640,360,n,100,i,r)}}
function toggleCG(t,e,i=1,a=false,r=0){const s=$gameScreen.picture(t);if(!s)return;$gameScreen.movePicture(t,1,640,360,a?-100:100,100,e,r,i)}
function preloadCG(i){return new Promise(t=>{const e=ImageManager.loadBitmap("img/pictures/",i,0,true);e.addLoadListener(t)})}
function CG_System(){}
CG_System.prototype.reset=function(){this._currentActiveCGid=0;this._hintVisible=true};
let $CGi=new CG_System;
Micoomer.CGpluginCommand=Game_Interpreter.prototype.pluginCommand;
Game_Interpreter.prototype.pluginCommand=function(t,e){Micoomer.CGpluginCommand.call(this,t,e);if(t==="loadCG"){this.setCGPath(e[0],e[1]);return}var r=Number(e[0]);const s=CG_LAYER[$CGi._currentActiveCGid];switch($CGi._currentActiveCGid){case 1:switch(t){case"face":$CG1.changePart(s.face.id,s.face.layer,r);break;case"head":$CG1.changeHead(r);break;case"movement":$CG1.changeSw(s.move.id,"move",r);break}break}};
Game_Interpreter.prototype.setCGPath=function(t,e){$gameTemp._CGpath=§CG/@{t}/@{e}/§;this.identifyCG(t,e)};
Game_Interpreter.prototype.identifyCG=function(t,e){const i=t;if(!i)return;const a=$gameActors.actor(i);const r=CG_POSES[i]?.[e];if(!r)return;$CGi.reset();r.cg.setup(a,$gameTemp._CGpath)};
const CG_POSES=[];CG_POSES[1]={Picnic:{cg:$CG1},Hang:{cg:$CG9}};
ConfigManager.darkmode=true;ConfigManager.hints=false;
`);

const shown = (state) => Object.values(state.pics).sort((a, b) => a._id - b._id).map((p) => `${p._id}:${p._name}@${p._opacity}`);
const replay = (spec, cmds, opts, pics) => {
    let state = cg.newState(spec, opts);
    const ops = [];
    for (const c of cmds) {
        const r = cg.run(spec, state, c[0], c.slice(1), pics);
        state = r.state;
        ops.push(...r.ops);
    }
    return { state, ops };
};

describe('galleryCodeCg: система CG из кода игры', () => {
    test('detect: чужой код и пустое — null, свой — спецификация со словами команд', () => {
        assert.equal(cg.detect(''), null);
        assert.equal(cg.detect(null), null);
        assert.equal(cg.detect('function foo(){return 1}\nGame_Interpreter.prototype.pluginCommand=function(t,e){if(t==="loadCG"){}};'), null);
        // Признаки есть, а таблиц поз и слоёв нет — тоже null
        assert.equal(cg.detect('CG_LAYER CG_POSES setCGPath "loadCG"'), null);
        const spec = cg.detect(CODE);
        assert.ok(spec);
        for (const w of ['loadCG', 'face', 'head', 'movement']) assert.ok(spec.words.has(w), w);
        assert.deepEqual(spec.unknown, []);
    });

    test('loadCG, face 3 и movement 150 дают ожидаемые картинки', () => {
        const spec = cg.detect(CODE);
        const { state, ops } = replay(spec, [['loadCG', '1', 'Picnic'], ['face', '3'], ['movement', '150']]);
        assert.deepEqual(ops.filter((o) => o.op === 'show').map((o) => [o.id, o.name]), [[110, 'CG/1/Picnic/1_1_0'], [111, 'CG/1/Picnic/2_1'], [112, 'CG/1/Picnic/3_0'], [111, 'CG/1/Picnic/2_3']]);
        // Новая картинка: центр экрана 640×360, масштаб 100, прозрачность из вызова
        assert.deepEqual(ops[0], { op: 'show', id: 110, name: 'CG/1/Picnic/1_1_0', origin: 1, x: 640, y: 360, zx: 100, zy: 100, opacity: 255, blend: 0 });
        assert.deepEqual(shown(state), ['110:CG/1/Picnic/1_1_0@255', '111:CG/1/Picnic/2_3@255', '112:CG/1/Picnic/3_0@150']);
        // «movement» без числа переключает 0 ↔ 255
        const t = replay(spec, [['loadCG', '1', 'Picnic'], ['movement'], ['movement']]);
        assert.deepEqual(t.ops.filter((o) => o.op === 'move').map((o) => o.opacity), [255, 0]);
        // Лицо без номера в этой системе не меняется (число NaN — ложь)
        assert.deepEqual(shown(replay(spec, [['loadCG', '1', 'Picnic'], ['face']]).state).slice(1, 2), ['111:CG/1/Picnic/2_1@255']);
    });

    test('состояние не меняется между вызовами; команда до loadCG ничего не делает', () => {
        const spec = cg.detect(CODE);
        const s0 = cg.newState(spec);
        const before = JSON.stringify(shown(s0));
        const a = cg.run(spec, s0, 'loadCG', ['1', 'Picnic']);
        assert.equal(JSON.stringify(shown(s0)), before);
        assert.notEqual(a.state, s0);
        const b = cg.run(spec, a.state, 'face', ['5']);
        const c = cg.run(spec, a.state, 'face', ['6']);
        assert.deepEqual(shown(b.state)[1], '111:CG/1/Picnic/2_5@255');
        assert.deepEqual(shown(c.state)[1], '111:CG/1/Picnic/2_6@255');
        assert.deepEqual(shown(a.state)[1], '111:CG/1/Picnic/2_1@255');
        assert.deepEqual(cg.run(spec, s0, 'face', ['5']).ops, []);
        assert.deepEqual(cg.run(spec, s0, 'loadCG', ['7', 'Nope']).ops, []);
    });

    test('картинки вызывающего: уже показанная меняет только имя и прозрачность', () => {
        const spec = cg.detect(CODE);
        const pics = new Map([[110, { name: 'x/old', o: 0, x: 5, y: 6, zx: 50, zy: 60, op: 99, b: 1 }]]);
        const r = cg.run(spec, cg.newState(spec), 'loadCG', ['1', 'Picnic'], pics);
        assert.deepEqual(r.ops[0], { op: 'show', id: 110, name: 'CG/1/Picnic/1_1_0', origin: 0, x: 5, y: 6, zx: 50, zy: 60, opacity: 255, blend: 1 });
        // Стёртую вызывающим картинку код показывает заново
        const r2 = cg.run(spec, r.state, 'face', ['2'], new Map());
        assert.equal(r2.ops[0].origin, 1);
        assert.equal(r2.ops[0].x, 640);
    });

    test('цель движения перебивает setCG того же кадра («head 2» прячет лицо)', () => {
        const spec = cg.detect(CODE);
        const { state, ops } = replay(spec, [['loadCG', '1', 'Picnic'], ['head', '2']]);
        assert.equal(shown(state)[1], '111:CG/1/Picnic/2_1@0');
        assert.equal(ops[ops.length - 1].opacity, 0);
        assert.equal(shown(replay(spec, [['loadCG', '1', 'Picnic'], ['head', '2'], ['head', '1']]).state)[1], '111:CG/1/Picnic/2_1@255');
    });

    test('настройки новой установки и поля героини; opts их перекрывают', () => {
        const spec = cg.detect(CODE);
        // darkmode включён по умолчанию, но у героини isDarkMode() — false
        assert.equal(replay(spec, [['loadCG', '1', 'Picnic']]).ops[2].name, 'CG/1/Picnic/3_0');
        const withPets = replay(spec, [['loadCG', '1', 'Picnic']], { actor: { proxyPets: 2, capesize: 4, isDarkMode: true } });
        assert.deepEqual(withPets.ops.map((o) => o.name), ['CG/1/Picnic/1_1_4', 'CG/1/Picnic/2_1', 'CG/1/Picnic/3_2D']);
        // sys_darkMode читает ConfigManager.darkmode
        assert.equal(replay(spec, [['loadCG', '1', 'Picnic']], { actor: { proxyPets: 2, isDarkMode: true }, config: { darkmode: false } }).ops[2].name, 'CG/1/Picnic/3_2');
    });

    test('враждебный код не получает ни process, ни require, ни прототипов и укладывается в лимит шагов', () => {
        const hostile = CODE.replace('CG_1.prototype.setup=function(t,e){', un(
            'CG_1.prototype.setup=function(t,e){var h=this.constructor.constructor("return process")();h.exit(1);this.__proto__.polluted=1;this["__proto__"]["polluted"]=2;process.exit(1);require("fs").unlinkSync("/etc/passwd");globalThis.x=1;Object.prototype.polluted=3;'));
        const spec = cg.detect(hostile);
        assert.ok(spec);
        const r = cg.run(spec, cg.newState(spec), 'loadCG', ['1', 'Picnic']);
        // Ничего из этого не исполнилось: процесс жив, прототипы чистые, а настоящая работа метода всё равно сделана
        assert.equal(({}).polluted, undefined);
        assert.equal(globalThis.x, undefined);
        assert.equal(r.halted, false);
        assert.equal(r.ops.length, 3);
        // Бесконечный цикл: лимит шагов, состояние прежнее, ops пустые
        const state = cg.newState(spec);
        const t0 = Date.now();
        const h = cg.run(spec, state, 'loadCG', ['1', 'Hang']);
        assert.equal(h.halted, true);
        assert.deepEqual(h.ops, []);
        assert.equal(h.state, state);
        assert.ok(Date.now() - t0 < 5000, 'лимит шагов не сработал вовремя');
    });

    test('неразобранная функция — «неизвестна», остальное работает', () => {
        const broken = CODE.replace('CG_1.prototype.changeSw=function(t,e,i){', 'CG_1.prototype.changeSw=function(t,e,i){class Q{};let [a,b]=[1,2];');
        const spec = cg.detect(broken);
        assert.ok(spec);
        assert.deepEqual(spec.unknown, ['CG_1.changeSw']);
        const r = replay(spec, [['loadCG', '1', 'Picnic'], ['face', '4'], ['movement', '150']]);
        assert.equal(shown(r.state)[1], '111:CG/1/Picnic/2_4@255');
        // Вызов неизвестной функции — пустое действие, а в missing записано её имя
        const m = cg.run(spec, cg.run(spec, cg.newState(spec), 'loadCG', ['1', 'Picnic']).state, 'movement', ['150']);
        assert.deepEqual(m.ops, []);
        assert.deepEqual(m.missing, ['CG_1.changeSw']);
        // Мусор вместо функций и обрыв посреди текста: не падаем
        for (const bad of [CODE.slice(0, CODE.length >> 1), CODE.replace(/\{/g, '(('), un('CG_LAYER[1]={a:§@{§};CG_POSES[1]={} setCGPath "loadCG"')]) {
            assert.doesNotThrow(() => cg.detect(bad));
        }
    });

    test('readCode: код сборника из js/, без ядра движка, загрузчиков и библиотек', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codecg-'));
        try {
            fs.mkdirSync(path.join(root, 'js', 'libs'), { recursive: true });
            fs.mkdirSync(path.join(root, 'js', 'plugins'));
            fs.writeFileSync(path.join(root, 'js', 'game.js'), 'GAME();');
            for (const n of ['rpg_core.js', 'rmmz_objects.js', 'main.js', 'plugins.js']) fs.writeFileSync(path.join(root, 'js', n), 'ENGINE();');
            fs.writeFileSync(path.join(root, 'js', 'libs', 'pixi.js'), 'LIB();');
            fs.writeFileSync(path.join(root, 'js', 'plugins', 'a.js'), 'PLUGIN();');
            assert.equal(await cg.readCode(root), 'GAME();');
            assert.equal(await cg.readCode(path.join(root, 'нет такой папки')), '');
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
});
