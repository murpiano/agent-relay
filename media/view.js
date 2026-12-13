(function(){
  const vscode=acquireVsCodeApi();const app=document.getElementById('app');const saved=vscode.getState()||{};
  const state={messages:[],busy:false,turnStartedAt:0,activityStartedAt:0,connected:false,cwd:'',questions:[],error:'',draft:saved.draft||'',files:[],threadId:saved.threadId||null,title:saved.title||'New chat',models:[],model:null,effort:null,tokenUsage:null,limits:null,menu:null,showStatus:false,reasoningMode:'compact',showAnswerDots:false,confirmFullAccess:false,lightbox:null,openToolGroups:new Set(),toolStartedAt:new Map(),previews:new Map(),permissionMode:['ask','approve','full'].includes(saved.permissionMode)?saved.permissionMode:'ask'};
  function setAnswerDots(value){state.showAnswerDots=value;document.body.classList.toggle('hideAnswerDots',!value);}
  let followTail=true;let userScrollIntent=false;let userScrollTimer;let tailFrame=0;let dockObserver;
  function pinTail(stream){if(!followTail)return;stream.scrollTop=stream.scrollHeight;cancelAnimationFrame(tailFrame);tailFrame=requestAnimationFrame(()=>{if(followTail&&stream.isConnected)stream.scrollTop=stream.scrollHeight;});}
  function bindStream(stream){const markIntent=()=>{userScrollIntent=true;clearTimeout(userScrollTimer);userScrollTimer=setTimeout(()=>{userScrollIntent=false;},250);};stream.addEventListener('wheel',event=>{markIntent();if(event.deltaY<0)followTail=false;},{passive:true});stream.addEventListener('pointerdown',markIntent,{passive:true});stream.addEventListener('touchstart',markIntent,{passive:true});stream.addEventListener('keydown',markIntent);stream.addEventListener('scroll',()=>{if(userScrollIntent)followTail=stream.scrollHeight-stream.scrollTop-stream.clientHeight<=32;},{passive:true});stream.addEventListener('load',()=>pinTail(stream),true);}
  function persist(){vscode.setState({threadId:state.threadId,title:state.title,draft:state.draft,permissionMode:state.permissionMode});}
  const allowed=new Set(['P','BR','STRONG','EM','S','H1','H2','H3','H4','UL','OL','LI','BLOCKQUOTE','PRE','CODE','A','TABLE','THEAD','TBODY','TR','TH','TD','HR']);
  function safeMarkdown(html){const parsed=new DOMParser().parseFromString(html||'','text/html');const fragment=document.createDocumentFragment();function append(source,target){for(const node of source.childNodes){if(node.nodeType===Node.TEXT_NODE){target.appendChild(document.createTextNode(node.textContent||''));continue;}if(node.nodeType!==Node.ELEMENT_NODE)continue;if(!allowed.has(node.tagName)){append(node,target);continue;}const element=document.createElement(node.tagName.toLowerCase());if(node.tagName==='A'){const href=node.getAttribute('href')||'';if(/^https?:\/\//i.test(href)||/^mailto:/i.test(href)){element.setAttribute('href',href);element.setAttribute('rel','noopener noreferrer');}}append(node,element);target.appendChild(element);}}append(parsed.body,fragment);return fragment;}
  const el=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
  function button(cls,label,title,click){const node=el('button',cls,label);node.type='button';node.title=title;node.setAttribute('aria-label',title);node.addEventListener('click',click);return node;}
  function icon(name){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','16');svg.setAttribute('height','16');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.8');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');const shapes={plus:['M12 5v14','M5 12h14'],up:['M12 19V5','M5 12l7-7 7 7'],stop:['M6 6h12v12H6z'],chevron:['M6 9l6 6 6-6'],shield:['M12 2.5 20 6v5.5c0 5-3.2 8.2-8 10-4.8-1.8-8-5-8-10V6z'],paperclip:['M8 12.5 14.5 6a3 3 0 0 1 4.2 4.2l-8 8a5 5 0 0 1-7.1-7.1l8.4-8.4'],clock:['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18','M12 7v5l3 2'],close:['M5 5l14 14','M19 5 5 19']};for(const d of shapes[name]||[]){const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d',d);svg.append(path);}return svg;}
  const time=seconds=>new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'}).format(new Date(seconds*1000));
  function modelName(){return state.models.find(item=>item.model===state.model)?.displayName||state.model||'Codex';}
  function formatTokens(count){return count>=1e6?(count/1e6).toFixed(1)+'m':count>=1e3?(count/1e3).toFixed(1)+'k':String(count||0);}
  function formatElapsed(ms){const seconds=Math.max(0,Math.floor(ms/1000));return seconds<60?seconds+' с':Math.floor(seconds/60)+' мин '+String(seconds%60).padStart(2,'0')+' с';}
  function dot(cls,label,startedAt){const mark=el('span',cls);mark.tabIndex=0;mark.setAttribute('aria-label',label);if(startedAt)mark.dataset.timerStart=String(startedAt);mark.append(el('span','durationTooltip',label));return mark;}
  function progressCopy(textClass,summary,running,startedAt){
    const copy=el('span','progressCopy '+textClass,summary);
    if(running)copy.style.animationDelay='-'+(Math.max(0,Date.now()-startedAt)%2000)+'ms';
    return copy;
  }
  setAnswerDots(false);
  setInterval(()=>{for(const mark of document.querySelectorAll('[data-timer-start]')){const label='Выполняю '+formatElapsed(Date.now()-Number(mark.dataset.timerStart));mark.setAttribute('aria-label',label);mark.querySelector('.durationTooltip').textContent=label;}},1000);
  function toolType(message){return message.title==='Files changed'?'Files':message.title?.startsWith('MCP')?'MCP':message.title?.startsWith('Tool')?'Tool':'Bash';}
  function toolSummaryText(message,running){const title=message.title||'';
    if(title==='Files changed')return running?'Изменяю файлы':'Изменены файлы';
    if(/sync\.sh/.test(title))return running?'Синхронизирую рабочее пространство':'Синхронизация рабочего пространства';
    if(/--install-extension|\bvsce\s+package\b/.test(title))return running?'Устанавливаю расширение':'Расширение установлено';
    if(/\b(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:build|package)\b/.test(title))return running?'Собираю проект':'Сборка проекта';
    if(/\b(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:test|check|lint)\b|\bpytest\b/.test(title))return running?'Проверяю проект':'Проверка проекта';
    if(/\bsha256sum\b|\bshasum\b/.test(title))return running?'Сверяю файлы сборки':'Файлы сборки сверены';
    if(/\bgit\s+(?:status|diff|log)\b/.test(title))return running?'Проверяю изменения проекта':'Изменения проекта проверены';
    if(/\b(?:sed|cat|head|tail)\b/.test(title))return running?'Изучаю исходный код':'Исходный код изучен';
    if(/\b(?:rg|grep|find)\b/.test(title))return running?'Ищу в файлах':'Поиск в файлах';
    if(/\b(?:curl|wget)\b/.test(title))return running?'Проверяю ответ сервиса':'Ответ сервиса проверен';
    if(/\b(?:python|python3|node)\b/.test(title))return running?'Проверяю работу скрипта':'Работа скрипта проверена';
    if(title.startsWith('MCP'))return running?'Проверяю данные через инструмент':'Данные инструмента проверены';
    return running?'Проверяю текущий шаг':'Текущий шаг проверен';
  }
  function activitySummary(messages){const text=messages.map(item=>item.text||'').join(' ').replace(/\s+/g,' ').trim();const first=text.match(/^.{1,190}?(?:[.!?](?=\s|$)|$)/)?.[0]||text.slice(0,190);return first.length<text.length?first.replace(/[\s,;:]+$/,'')+'…':first;}
  function renderActivity(messages,running){const row=el('div','activityRow'+(running?' running':''));const startedAt=running?(state.turnStartedAt?state.turnStartedAt*1000:state.activityStartedAt||Date.now()):0;row.append(dot('activityDot',running?'Выполняю '+formatElapsed(Date.now()-startedAt):'Действие завершено',startedAt),progressCopy('activityText',activitySummary(messages)||(running?'Анализирую задачу':'Шаг завершён'),running,startedAt));return row;}
  function renderCompactThinking(){const row=el('div','thinkingCompact running');const startedAt=state.turnStartedAt?state.turnStartedAt*1000:state.activityStartedAt||Date.now();row.append(progressCopy('activityText','Думаю',true,startedAt));return row;}
  function renderTool(message){const details=el('details','tool');const summary=el('summary','toolSummary');summary.append(el('strong','toolType',toolType(message)),el('span','toolDescription',message.title||'Working'),icon('chevron'));details.append(summary);const input=el('div','toolInput');input.append(el('span','toolLineLabel','IN'),el('pre','toolCommand',message.title||''));details.append(input);if(message.text){const output=el('div','toolOutputRow');output.append(el('span','toolLineLabel','OUT'));if(message.title==='Files changed'){const files=el('div','changedFiles');for(const file of message.text.split('\n').filter(Boolean)){const name=file.split(/[\\/]/).pop()||file;const open=button('changedFile',name,'Открыть в этом окне: '+file,()=>vscode.postMessage({type:'openFile',path:file}));open.append(el('span','',file));files.append(open);}output.append(files);}else output.append(el('pre','toolOutput',message.text));details.append(output);}return details;}
  function renderToolGroup(messages,note){const key=messages[0].id;const running=[...messages].reverse().find(item=>item.status&&item.status!=='completed'&&item.status!=='failed');const latest=running||messages.at(-1);const failed=!running&&latest.status==='failed';const details=el('details','toolRun'+(running?' running':failed?' failed':''));details.open=state.openToolGroups.has(key);const fill=()=>{if(details.querySelector('.toolRunBody'))return;const body=el('div','toolRunBody');for(const message of messages)body.append(renderTool(message));details.append(body);};if(details.open)fill();details.addEventListener('toggle',()=>{if(details.open){state.openToolGroups.add(key);fill();}else state.openToolGroups.delete(key);});const summary=el('summary','toolRunSummary');const startedAt=running?(running.timestamp?running.timestamp*1000:(state.toolStartedAt.get(key)||Date.now())):0;if(running&&!state.toolStartedAt.has(key))state.toolStartedAt.set(key,startedAt);const durations=messages.map(item=>item.durationMs).filter(value=>typeof value==='number');const duration=durations.length?durations.reduce((total,value)=>total+value,0):null;const tooltip=running?'Выполняю '+formatElapsed(Date.now()-startedAt):failed?duration==null?'Ошибка при выполнении':'Ошибка через '+formatElapsed(duration):duration==null?'Время выполнения недоступно':'Выполнено за '+formatElapsed(duration);const noteText=activitySummary(note||[]);summary.append(dot('toolRunDot',tooltip,startedAt),progressCopy('toolRunCurrent',noteText|| (failed?'Проверка завершилась с ошибкой':toolSummaryText(latest,!!running)),!!running,startedAt),el('span','toolRunCount',String(messages.length)));const chevron=el('span','toolRunChevron');chevron.append(icon('chevron'));summary.append(chevron);details.prepend(summary);return details;}
  function renderMessage(message,durationMs){
    if(message.kind==='divider')return null;
    if(message.kind==='tool')return renderToolGroup([message]);
    const finalAnswer=message.kind==='assistant'&&message.phase==='final_answer';
    const group=el('div','messageGroup '+message.kind+(finalAnswer?' finalAnswer':''));if(message.timestamp&&message.kind==='user')group.append(el('div','messageTime',time(message.timestamp)+' МСК'));
    if(finalAnswer&&durationMs!=null)group.append(el('div','answerDuration','Работал на протяжении '+formatElapsed(durationMs)));
    if(message.kind==='assistant'){const label=durationMs==null?'Время ответа недоступно':'Завершено за '+formatElapsed(durationMs);group.append(dot('messageDot',label));}
    const entry=el('article','entry '+message.kind+(message.phase?' '+message.phase:''));
    if(message.kind==='assistant')entry.append(safeMarkdown(message.html||''));else {
      if(message.images?.length){const attachments=el('div','messageAttachments');for(const image of message.images){const chip=el('div','fileChip imageChip messageAttachment');const preview=state.previews.get(image.path);if(preview){const open=button('filePreview','', 'Открыть '+image.name,()=>{state.lightbox={path:image.path,name:image.name};render();});const thumbnail=el('img','fileThumbnail');thumbnail.src=preview;thumbnail.alt=image.name;open.append(thumbnail);chip.append(open);}else chip.append(el('div','filePreview imageFallback',image.name));const name=el('span','fileChipName',image.name);name.title=image.name;chip.append(name);attachments.append(chip);}entry.append(attachments);}
      if(message.text)entry.append(el('div','userText',message.text));
    }
    group.append(entry);return group;
  }
  function modelMenu(){const menu=el('div','popMenu modelMenu');menu.setAttribute('role','dialog');menu.setAttribute('aria-label','Выбрать модель');menu.append(el('div','menuHeading','Выбрать модель'));
    if(!state.models.length)menu.append(el('div','menuEmpty','Models unavailable'));
    for(const model of state.models){const row=button('modelOption'+(state.model===model.model?' selected':''),'',model.displayName,()=>{state.model=model.model;state.effort=model.defaultEffort;state.menu=null;vscode.postMessage({type:'selectModel',model:state.model,effort:state.effort});render();});row.append(el('span','',model.displayName),el('span','',state.model===model.model?'✓':''));menu.append(row);}
    if((state.models.find(item=>item.model===state.model)?.efforts||[]).length>1)menu.append(button('modelEffortLink','Выбрать усилие','Выбрать усилие рассуждения',()=>{state.menu='effort';render();}));
    return menu;
  }
  const effortLabels={low:'Низкое',medium:'Среднее',high:'Высокое',xhigh:'Очень высокое',max:'Максимальное',ultra:'Ультра'};
  function effortMenu(){const menu=el('div','popMenu effortMenu');menu.setAttribute('role','dialog');menu.setAttribute('aria-label','Выберите усилие');const efforts=state.models.find(item=>item.model===state.model)?.efforts||[];menu.append(el('div','effortCurrent',effortLabels[state.effort]||state.effort||'Усилие'));menu.append(el('div','effortModel',modelName()));const choices=el('div','effortScale');for(const effort of efforts){const selected=effort===state.effort;const option=button('effortStep'+(selected?' selected':''),'','Усилие: '+(effortLabels[effort]||effort),()=>{state.effort=effort;state.menu=null;vscode.postMessage({type:'selectModel',model:state.model,effort});render();});option.setAttribute('aria-pressed',String(selected));option.append(el('span','effortStepDot'));choices.append(option);}menu.append(choices);return menu;}
  function addMenu(){const menu=el('div','popMenu addMenu');menu.setAttribute('role','menu');menu.append(el('div','menuHeading','Добавить'));const files=button('addMenuOption','','Файлы и папки',openPicker);files.append(icon('paperclip'),el('span','','Файлы и папки'));menu.append(files);return menu;}
  const permissionOptions=[
    ['ask','Запрашивать разрешение','Внешние файлы и интернет требуют подтверждения'],
    ['approve','Подтверждать за меня','Спрашивать только о потенциально опасных действиях'],
    ['full','Полный доступ','Файлы и интернет без ограничений и запросов']
  ];
  function choosePermission(mode){state.permissionMode=mode;state.menu=null;state.confirmFullAccess=false;persist();vscode.postMessage({type:'setPermissionMode',mode});render();}
  function permissionsMenu(){const menu=el('div','popMenu permissionsMenu');menu.setAttribute('role','menu');menu.append(el('div','menuHeading','Как подтверждать действия Codex?'));
    for(const [mode,label,detail] of permissionOptions){const row=button('permissionOption'+(state.permissionMode===mode?' selected':''),'',label,()=>{if(mode==='full'&&state.permissionMode!=='full'){state.menu=null;state.confirmFullAccess=true;render();return;}choosePermission(mode);});row.setAttribute('role','menuitemradio');row.setAttribute('aria-checked',String(state.permissionMode===mode));const copy=el('span','permissionCopy');copy.append(el('strong','',label),el('small','',detail));row.append(copy,el('span','permissionCheck',state.permissionMode===mode?'✓':''));menu.append(row);}return menu;
  }
  function fullAccessDialog(){const overlay=el('div','overlay');const card=el('section','statusDialog');card.setAttribute('role','dialog');card.setAttribute('aria-modal','true');card.setAttribute('aria-label','Включить полный доступ');card.append(el('div','statusHead','Включить полный доступ?'));card.append(el('p','fullAccessWarning','Codex сможет выполнять команды, менять любые файлы и пользоваться интернетом без подтверждения.'));const actions=el('div','pendingActions');actions.append(button('smallButton','Отменить','Оставить текущие права',()=>{state.confirmFullAccess=false;render();}));actions.append(button('smallButton primary','Подтвердить','Включить полный доступ',()=>choosePermission('full')));card.append(actions);overlay.append(card);return overlay;}
  function imageDialog(){const image=state.lightbox;const overlay=el('div','overlay imageOverlay');overlay.addEventListener('click',event=>{if(event.target===overlay){state.lightbox=null;render();}});const card=el('section','imageDialog');card.setAttribute('role','dialog');card.setAttribute('aria-modal','true');card.setAttribute('aria-label','Просмотр изображения: '+image.name);const head=el('div','imageDialogHead');head.append(el('span','',image.name),button('closeButton','×','Закрыть изображение',()=>{state.lightbox=null;render();}));card.append(head);const picture=el('img','imageFull');picture.src=state.previews.get(image.path)||'';picture.alt=image.name;card.append(picture);overlay.append(card);return overlay;}
  function openPicker(){state.menu=null;render();vscode.postMessage({type:'filePickerOpen'});}
  function commandMenu(){const menu=el('div','popMenu commandMenu');menu.setAttribute('role','menu');for(const [label,detail,action] of [['/status','Context and limits',()=>{state.menu=null;state.showStatus=true;render();}],['/model','Choose model',()=>{state.menu='model';render();}],['/new','New session',()=>vscode.postMessage({type:'new'})]]){const row=button('commandOption','',label,action);row.append(el('strong','',label),el('span','',detail));menu.append(row);}return menu;}
  function statusDialog(){const overlay=el('div','overlay');overlay.addEventListener('click',event=>{if(event.target===overlay){state.showStatus=false;render();}});const card=el('section','statusDialog');card.setAttribute('role','dialog');card.setAttribute('aria-modal','true');card.setAttribute('aria-label','Context usage');const head=el('div','statusHead');head.append(el('strong','','Context usage'),button('closeButton','×','Close status',()=>{state.showStatus=false;render();}));card.append(head);card.append(el('div','statusModel',modelName()+(state.effort?' · '+state.effort:'')));
    const usage=state.tokenUsage;const total=usage?.total?.totalTokens;const windowSize=usage?.modelContextWindow;const used=total!=null&&windowSize?Math.min(100,total/windowSize*100):null;
    card.append(el('div','contextNumbers',used===null?'Token usage unavailable':formatTokens(total)+' / '+formatTokens(windowSize)+' tokens ('+Math.round(used)+'%)'));
    const track=el('div','contextTrack');if(used!==null){const fill=el('div','contextFill');fill.style.width=used+'%';track.append(fill);}card.append(track);
    if(usage){const rows=el('div','statusRows');for(const [label,value] of [['Input',usage.total?.inputTokens],['Cached input',usage.total?.cachedInputTokens],['Output',usage.total?.outputTokens]]){const row=el('div','statusRow');row.append(el('span','',label),el('span','',value==null?'—':formatTokens(value)));rows.append(row);}card.append(rows);}
    const limits=state.limits?.rateLimits;for(const [label,limit] of [['5-hour limit',limits?.primary],['Weekly limit',limits?.secondary]]){if(!limit)continue;const row=el('div','statusRow');row.append(el('span','',label),el('span','',Math.round(100-Number(limit.usedPercent||0))+'% remaining'));card.append(row);}
    if(state.threadId)card.append(el('div','threadId','Thread: '+state.threadId));overlay.append(card);return overlay;
  }
  function resolveQuestion(question,answer){state.questions=state.questions.filter(item=>item.key!==question.key);vscode.postMessage({type:'answer',key:question.key,...answer});render();}
  function renderQuestion(question){
    const card=el('section','pending');card.setAttribute('role','group');
    if(question.type==='approval'){
      card.append(el('div','pendingTitle','Требуется разрешение'),el('div','pendingQuestion',question.title==='Run command?'?'Выполнить команду?':'Применить изменения файлов?'));
      if(question.detail){const detail=String(question.detail);const firstLine=detail.split('\n').find(line=>line.trim())||detail;card.append(el('div','approvalSummary',firstLine.length>160?firstLine.slice(0,157)+'…':firstLine));const full=el('details','approvalMore');full.append(el('summary','','Показать команду полностью'),el('pre','approvalDetail',detail));card.append(full);}
      const actions=el('div','pendingActions');const decisions=question.availableDecisions||['decline','accept'];
      if(decisions.includes('decline'))actions.append(button('smallButton','Отклонить','Отклонить действие',()=>resolveQuestion(question,{decision:'decline'})));
      if(decisions.includes('acceptForSession'))actions.append(button('smallButton','На сеанс','Разрешить на текущий сеанс',()=>resolveQuestion(question,{decision:'acceptForSession'})));
      if(decisions.includes('accept'))actions.append(button('smallButton primary','Разрешить','Разрешить один раз',()=>resolveQuestion(question,{decision:'accept'})));
      card.append(actions);return card;
    }
    card.append(el('div','pendingTitle','Вопрос от Codex'));
    const answers=question.answers||(question.answers={});
    const actions=el('div','pendingActions');const submit=button('smallButton primary','Отправить ответ','Отправить выбранные ответы',()=>resolveQuestion(question,{answers}));
    const update=()=>{submit.disabled=!question.questions.every(item=>String(answers[item.id]||'').trim());};
    for(const item of question.questions){
      const group=el('fieldset','questionGroup');if(item.header)group.append(el('legend','questionHeader',item.header));group.append(el('div','pendingQuestion',item.question||''));
      const options=item.options||[];const radioName='answer-'+question.key+'-'+item.id;
      for(const option of options){const row=el('label','answerOption');const radio=el('input','answerRadio');radio.type='radio';radio.name=radioName;radio.value=option.label;radio.checked=answers[item.id]===option.label;radio.addEventListener('change',()=>{answers[item.id]=option.label;update();});const copy=el('span','answerOptionCopy');copy.append(el('strong','',option.label));if(option.description)copy.append(el('small','',option.description));row.append(radio,copy);group.append(row);}
      if(item.isOther||!options.length){const other=el('input','other');other.type=item.isSecret?'password':'text';other.placeholder='Свой ответ';other.value=options.some(option=>option.label===answers[item.id])?'':answers[item.id]||'';other.setAttribute('aria-label','Свой ответ: '+(item.question||item.header||''));other.addEventListener('input',()=>{for(const radio of group.querySelectorAll('.answerRadio'))radio.checked=false;answers[item.id]=other.value;update();});group.append(other);}
      card.append(group);
    }
    update();actions.append(submit);card.append(actions);return card;
  }
  function renderMessages(stream){
    if(stream.scrollHeight-stream.scrollTop-stream.clientHeight<=2)followTail=true;
    const sameMessage=(a,b)=>a?.id===b?.id&&a.kind===b.kind&&a.text===b.text&&a.html===b.html&&a.title===b.title&&a.status===b.status&&a.phase===b.phase&&a.durationMs===b.durationMs&&JSON.stringify(a.images||[])===JSON.stringify(b.images||[]);
    const rows=[];
    for(let i=0;i<state.messages.length;){
      const message=state.messages[i];
      if(state.reasoningMode==='compact'&&(message.kind==='tool'||message.kind==='assistant'&&message.phase!=='final_answer')){i++;continue;}
      const preceding=[];
      if(message.kind==='assistant'&&message.phase==='commentary'){
        while(i<state.messages.length&&state.messages[i].kind==='assistant'&&state.messages[i].phase==='commentary')preceding.push(state.messages[i++]);
        if(state.messages[i]?.kind!=='tool'){
          const running=state.busy&&i===state.messages.length;
          rows.push({key:'activity:'+preceding[0].id,snapshot:preceding,running,build:()=>renderActivity(preceding,running)});
          continue;
        }
      }
      if(state.messages[i]?.kind==='tool'){
        const group=[];while(i<state.messages.length&&state.messages[i].kind==='tool')group.push(state.messages[i++]);
        rows.push({key:'tools:'+group[0].id,snapshot:[...group,...preceding],build:()=>renderToolGroup(group,preceding)});
      }else if(message.kind==='divider'){
        const previous=rows.at(-1);if(previous?.message?.kind==='assistant'&&previous.message.phase==='final_answer'){previous.snapshot.push(message);previous.build=()=>renderMessage(previous.message,message.durationMs);}i++;
      }else{rows.push({key:message.id,message,snapshot:[message],build:()=>renderMessage(message)});i++;}
    }
    if(state.busy){if(state.reasoningMode==='compact')rows.push({key:'thinking:current',snapshot:[],running:true,build:renderCompactThinking});else{const last=state.messages.at(-1);const activeTool=last?.kind==='tool'&&last.status&&last.status!=='completed'&&last.status!=='failed';const activeNote=last?.kind==='assistant'&&last.phase==='commentary';if(!activeTool&&!activeNote){const summary=last?.kind==='tool'?'Анализирую результат и планирую следующий шаг':last?.phase==='final_answer'?'Завершаю ответ':'Анализирую задачу';rows.push({key:'activity:current',snapshot:last?[last]:[],running:true,build:()=>renderActivity([{text:summary}],true)});}}}
    if(!rows.length)rows.push({key:'empty',snapshot:[],build:()=>{const empty=el('div','empty');empty.append(el('span','emptyMark','✳'));return empty;}});
    rows.forEach((row,index)=>{let current=stream.children[index];if(current?.dataset.key===row.key&&current._previewCount===state.previews.size&&current._running===row.running&&current._snapshot?.length===row.snapshot.length&&row.snapshot.every((message,i)=>sameMessage(message,current._snapshot[i])))return;const node=row.build();node.dataset.key=row.key;node._snapshot=row.snapshot.map(message=>({...message}));node._running=row.running;node._previewCount=state.previews.size;if(current?.dataset.key===row.key)current.replaceWith(node);else stream.insertBefore(node,current||null);});while(stream.children.length>rows.length)stream.lastElementChild.remove();
    pinTail(stream);
  }
  function render(){
    const oldStream=app.querySelector('.stream');const stream=oldStream||el('section','stream');if(!oldStream)bindStream(stream);stream.setAttribute('role','log');stream.setAttribute('aria-label','Conversation');renderMessages(stream);
    const active=document.activeElement;const focusedPrompt=active?.classList?.contains('prompt');const cursor=focusedPrompt?active.selectionStart:0;
    if(!oldStream)app.append(stream);
    const dock=el('div','dock');for(const question of state.questions)dock.append(renderQuestion(question));if(state.error){const error=el('div','error',state.error);error.setAttribute('role','alert');dock.append(error);}
    if(state.menu==='model')dock.append(modelMenu());if(state.menu==='effort')dock.append(effortMenu());if(state.menu==='add')dock.append(addMenu());if(state.menu==='commands')dock.append(commandMenu());if(state.menu==='permissions')dock.append(permissionsMenu());
    const composer=el('div','composer');if(state.files.length){const files=el('div','fileChips');for(const file of state.files){const preview=state.previews.get(file.path);const chip=el('div','fileChip'+(file.image&&preview?' imageChip':''));if(file.image&&preview){const open=button('filePreview','', 'Открыть '+file.name,()=>{state.lightbox={path:file.path,name:file.name};render();});const image=el('img','fileThumbnail');image.src=preview;image.alt=file.name;open.append(image);chip.append(open);}const name=el('span','fileChipName',file.name);name.title=file.name;chip.append(name);const remove=button('fileChipRemove','','Удалить '+file.name,()=>{state.files=state.files.filter(item=>item.path!==file.path);persist();render();});remove.append(icon('close'));chip.append(remove);files.append(chip);}composer.append(files);}
    const prompt=el('textarea','prompt');const sizePrompt=()=>{prompt.style.height='auto';prompt.style.height=Math.min(prompt.scrollHeight,Math.min(320,window.innerHeight*.4))+'px';};prompt.rows=1;prompt.placeholder='Спросите Codex или попросите внести изменения';prompt.value=state.draft;prompt.setAttribute('aria-label','Сообщение Codex');prompt.addEventListener('input',()=>{state.draft=prompt.value;persist();sizePrompt();});prompt.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();send();}});composer.append(prompt);
    const controls=el('div','controls');const attach=button('controlIcon attachButton','','Добавить',()=>{state.menu=state.menu==='add'?null:'add';render();});attach.append(icon('plus'));attach.setAttribute('aria-expanded',String(state.menu==='add'));controls.append(attach);
    const permissionLabel=permissionOptions.find(option=>option[0]===state.permissionMode)?.[1]||'Запрашивать разрешение';const compactPermission={ask:'Запрашивать',approve:'Авто',full:'Полный доступ'}[state.permissionMode]||'Запрашивать';const permissions=button('permissionButton','','Права: '+permissionLabel,()=>{state.menu=state.menu==='permissions'?null:'permissions';render();});permissions.dataset.mode=state.permissionMode;permissions.append(icon('shield'),el('span','permissionLabel',compactPermission),icon('chevron'));permissions.setAttribute('aria-expanded',String(state.menu==='permissions'));controls.append(permissions);
    controls.append(el('span','controlSpacer'));
    const modelControl=button('modelChip','', 'Выбрать модель и усилие',()=>{state.menu=state.menu==='model'?null:'model';render();});modelControl.append(el('span','modelLabel',modelName()+(state.effort?' '+(effortLabels[state.effort]||state.effort):'')),icon('chevron'));modelControl.setAttribute('aria-expanded',String(state.menu==='model'||state.menu==='effort'));controls.append(modelControl);
    const status=button('statusChip','',state.busy?'Codex работает':'Контекст и лимиты',()=>{state.showStatus=true;state.menu=null;render();});status.append(icon('clock'),el('span','',state.busy?'Работает':'Контекст'));controls.append(status);
    const sendButton=button('send'+(state.busy?' stop':'') ,'',state.busy?'Остановить':'Отправить сообщение',()=>state.busy?vscode.postMessage({type:'stop'}):send());sendButton.append(icon(state.busy?'stop':'up'));sendButton.disabled=!state.busy&&!state.draft.trim()&&!state.files.length;controls.append(sendButton);composer.append(controls);dock.append(composer,el('div','localMode','Работать локально'));const oldDock=app.querySelector('.dock');if(oldDock)oldDock.replaceWith(dock);else app.append(dock);sizePrompt();dockObserver?.disconnect();dockObserver=new ResizeObserver(()=>pinTail(stream));dockObserver.observe(dock);app.querySelectorAll('.overlay').forEach(layer=>layer.remove());
    pinTail(stream);stream.inert=!!(state.confirmFullAccess||state.lightbox);dock.inert=!!(state.confirmFullAccess||state.lightbox);if(state.showStatus)app.append(statusDialog());if(state.confirmFullAccess){app.append(fullAccessDialog());app.querySelector('.statusDialog button')?.focus();}if(state.lightbox){app.append(imageDialog());app.querySelector('.imageDialog button')?.focus();}if(focusedPrompt&&!state.confirmFullAccess&&!state.lightbox){prompt.focus({preventScroll:true});prompt.setSelectionRange(cursor,cursor);}
  }
  function send(){const text=state.draft.trim();if((!text&&!state.files.length)||state.busy)return;if(state.title==='New chat')state.title=(text||state.files.map(file=>file.name).join(', ')).replace(/\s+/g,' ').slice(0,60);state.draft='';const files=state.files;state.files=[];state.error='';state.menu=null;persist();vscode.postMessage({type:'send',text,files});render();}
  const pendingPaste=new Map();let pasteRequest=0;let pasteKeyTimer;
  function requestNativePaste(files,silent=false){const requestId=++pasteRequest;pendingPaste.set(requestId,files);vscode.postMessage({type:'pasteNativeClipboard',requestId,silent});}
  async function uploadClipboardFiles(files){const payload=[];for(const file of files){const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||'').split(',')[1]||'');reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});payload.push({name:file.name||'pasted-image.png',mime:file.type,base64});}vscode.postMessage({type:'pasteDataFiles',files:payload});}
  window.addEventListener('message',event=>{const message=event.data||{};
    if(message.type==='state'){const wasBusy=state.busy;state.messages=message.messages||[];state.busy=!!message.busy;if(state.busy&&!wasBusy)state.activityStartedAt=Date.now();else if(!state.busy)state.activityStartedAt=0;state.turnStartedAt=message.turnStartedAt||0;state.connected=!!message.connected;state.cwd=message.cwd||'';state.threadId=message.threadId||null;state.models=message.models||[];state.model=message.model||null;state.effort=message.effort||null;state.tokenUsage=message.tokenUsage||null;state.limits=message.limits||null;state.permissionMode=message.permissionMode||'ask';state.reasoningMode=message.reasoningMode==='detailed'?'detailed':'compact';setAnswerDots(message.showAnswerDots===true);persist();render();}
    if(message.type==='reasoningMode'){state.reasoningMode=message.value==='detailed'?'detailed':'compact';const stream=app.querySelector('.stream');if(stream)renderMessages(stream);}
    if(message.type==='showAnswerDots')setAnswerDots(message.value===true);
    if(message.type==='messages'){state.messages=message.messages||[];const stream=app.querySelector('.stream');if(stream)renderMessages(stream);}
    if(message.type==='question'||message.type==='approval'){state.questions.push(message);render();}
    if(message.type==='questionResolved'){state.questions=state.questions.filter(q=>q.key!==message.key);render();}
    if(message.type==='error'){state.error=message.text||'Unknown error';render();}
    if(message.type==='files'){for(const file of message.files||[])if(!state.files.some(item=>item.path===file.path))state.files.push(file);persist();render();}
    if(message.type==='imagePreview'){state.previews.set(message.path,message.preview);render();}
    if(message.type==='pasteNativeResult'){const files=pendingPaste.get(message.requestId)||[];pendingPaste.delete(message.requestId);if(!message.count&&files.length)void uploadClipboardFiles(files).catch(error=>{state.error=String(error);render();});}
  });
  document.addEventListener('paste',event=>{if(!event.target?.closest?.('.composer'))return;const files=[...(event.clipboardData?.files||[])];const uriList=event.clipboardData?.getData('text/uri-list')||'';const text=event.clipboardData?.getData('text/plain')||'';const fileType=[...(event.clipboardData?.types||[])].includes('Files');
    if(files.length||fileType){clearTimeout(pasteKeyTimer);event.preventDefault();requestNativePaste(files,true);return;}
    if(uriList.split(/\r?\n/).some(line=>line.startsWith('file://'))){clearTimeout(pasteKeyTimer);event.preventDefault();vscode.postMessage({type:'pasteUris',uris:uriList});return;}
    if(!text){clearTimeout(pasteKeyTimer);event.preventDefault();requestNativePaste([]);}
  });
  app.addEventListener('click',event=>{const link=event.target.closest?.('a');if(link){event.preventDefault();vscode.postMessage({type:'openLink',url:link.href});}});
  document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='v'&&event.target?.closest?.('.composer')){clearTimeout(pasteKeyTimer);pasteKeyTimer=setTimeout(()=>requestNativePaste([],true),100);}if(event.key==='Escape'&&(state.menu||state.showStatus||state.confirmFullAccess||state.lightbox)){state.menu=null;state.showStatus=false;state.confirmFullAccess=false;state.lightbox=null;render();}});
  document.addEventListener('pointerdown',event=>{if(state.menu&&!event.target.closest?.('.popMenu,.controls')){state.menu=null;render();}});
  persist();render();vscode.postMessage({type:'ready'});
})();
