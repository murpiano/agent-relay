(function(){
  const t = window.i18n.t;
  const vscode=acquireVsCodeApi();const app=document.getElementById('app');const saved=vscode.getState()||{};
  const promptHistory=window.agentRelayPromptHistory;let historyPosition=null;let historyDraft='';
  const state={nativeWindows:true,provider:saved.provider||'codex',providers:[{id:'codex',label:'Codex'},{id:'claude',label:'Claude'}],actions:[],actionsLoading:false,actionErrors:[],selectedActions:[],planning:false,goal:null,actionQuery:'',messages:[],busy:false,turnStartedAt:0,activityStartedAt:0,connected:false,cwd:'',questions:[],error:'',draft:saved.draft||'',files:[],threadId:saved.threadId||null,title:saved.title||'New chat',models:[],model:null,effort:null,tokenUsage:null,limits:null,menu:null,showStatus:false,reasoningMode:'compact',showAnswerDots:false,confirmFullAccess:false,lightbox:null,openToolGroups:new Set(),toolStartedAt:new Map(),previews:new Map(),permissionMode:['ask','approve','full'].includes(saved.permissionMode)?saved.permissionMode:'ask'};
  function setAnswerDots(value){state.showAnswerDots=value;document.body.classList.toggle('hideAnswerDots',!value);}
  let followTail=true;let userScrollIntent=false;let userScrollTimer;let tailFrame=0;let dockObserver;
  function pinTail(stream){if(!followTail)return;stream.scrollTop=stream.scrollHeight;cancelAnimationFrame(tailFrame);tailFrame=requestAnimationFrame(()=>{if(followTail&&stream.isConnected)stream.scrollTop=stream.scrollHeight;});}
  function bindStream(stream){const markIntent=()=>{userScrollIntent=true;clearTimeout(userScrollTimer);userScrollTimer=setTimeout(()=>{userScrollIntent=false;},250);};stream.addEventListener('wheel',event=>{markIntent();if(event.deltaY<0)followTail=false;},{passive:true});stream.addEventListener('pointerdown',markIntent,{passive:true});stream.addEventListener('touchstart',markIntent,{passive:true});stream.addEventListener('keydown',markIntent);stream.addEventListener('scroll',()=>{if(userScrollIntent)followTail=stream.scrollHeight-stream.scrollTop-stream.clientHeight<=32;},{passive:true});stream.addEventListener('load',()=>pinTail(stream),true);}
  const composerDrafts=saved.composerDrafts||{};
  Object.assign(state,composerDrafts[state.provider]||{});
  function persist(){composerDrafts[state.provider]={draft:state.draft,files:state.files};vscode.setState({threadId:state.threadId,title:state.title,provider:state.provider,composerDrafts,permissionMode:state.permissionMode});}
  function switchComposer(provider){if(provider===state.provider)return;persist();historyPosition=null;historyDraft='';state.provider=provider;state.draft=composerDrafts[provider]?.draft||'';state.files=composerDrafts[provider]?.files||[];state.menu=null;state.actionQuery='';state.slashFromPrompt=false;state.confirmFullAccess=false;state.error='';}
  const allowed=new Set(['P','BR','STRONG','EM','S','H1','H2','H3','H4','UL','OL','LI','BLOCKQUOTE','PRE','CODE','A','TABLE','THEAD','TBODY','TR','TH','TD','HR']);
  function safeMarkdown(html){const parsed=new DOMParser().parseFromString(html||'','text/html');const fragment=document.createDocumentFragment();function append(source,target){for(const node of source.childNodes){if(node.nodeType===Node.TEXT_NODE){target.appendChild(document.createTextNode(node.textContent||''));continue;}if(node.nodeType!==Node.ELEMENT_NODE)continue;if(!allowed.has(node.tagName)){append(node,target);continue;}const element=document.createElement(node.tagName.toLowerCase());if(node.tagName==='A'){const href=node.getAttribute('href')||'';if(/^https?:\/\//i.test(href)||/^mailto:/i.test(href)){element.setAttribute('href',href);element.setAttribute('rel','noopener noreferrer');}}append(node,element);target.appendChild(element);}}append(parsed.body,fragment);return fragment;}
  const el=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
  function button(cls,label,title,click){const node=el('button',cls,label);node.type='button';node.title=title;node.setAttribute('aria-label',title);node.addEventListener('click',click);return node;}
  function icon(name){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','16');svg.setAttribute('height','16');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.8');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');const shapes={plus:['M12 5v14','M5 12h14'],up:['M12 19V5','M5 12l7-7 7 7'],stop:['M6 6h12v12H6z'],chevron:['M6 9l6 6 6-6'],shield:['M12 2.5 20 6v5.5c0 5-3.2 8.2-8 10-4.8-1.8-8-5-8-10V6z'],paperclip:['M8 12.5 14.5 6a3 3 0 0 1 4.2 4.2l-8 8a5 5 0 0 1-7.1-7.1l8.4-8.4'],clock:['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18','M12 7v5l3 2'],copy:['M8 8h11v13H8z','M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h3'],check:['m5 12 4 4L19 6'],close:['M5 5l14 14','M19 5 5 19']};for(const d of shapes[name]||[]){const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d',d);svg.append(path);}return svg;}
  const time=seconds=>new Intl.DateTimeFormat(window.i18n.locale,{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'}).format(new Date(seconds*1000));
  function modelName(){return state.models.find(item=>item.model===state.model)?.displayName||state.model||agentLabel(state.provider);}
  function formatTokens(count){return new Intl.NumberFormat(window.i18n.locale,{notation:'compact',maximumFractionDigits:1}).format(count||0);}
  function formatElapsed(ms){const seconds=Math.max(0,Math.floor(ms/1000));return seconds<60?t('time.elapsed_seconds',{seconds}):t('time.elapsed_minutes',{minutes:Math.floor(seconds/60),seconds:String(seconds%60).padStart(2,'0')});}
  function dot(cls,label,startedAt){const mark=el('span',cls);mark.tabIndex=0;mark.setAttribute('aria-label',label);if(startedAt)mark.dataset.timerStart=String(startedAt);mark.append(el('span','durationTooltip',label));return mark;}
  function progressCopy(textClass,summary,running,startedAt){
    const copy=el('span','progressCopy '+textClass,summary);
    if(running)copy.style.animationDelay='-'+(Math.max(0,Date.now()-startedAt)%2000)+'ms';
    return copy;
  }
  setAnswerDots(false);
  setInterval(()=>{for(const mark of document.querySelectorAll('[data-timer-start]')){const label=t("ui.running_for")+formatElapsed(Date.now()-Number(mark.dataset.timerStart));mark.setAttribute('aria-label',label);mark.querySelector('.durationTooltip').textContent=label;}},1000);
  function toolType(message){return message.title==='Files changed'?t('ui.files'):message.title?.startsWith('MCP')?'MCP':message.title?.startsWith('Tool')?t('ui.tool'):'Bash';}
  function toolSummaryText(message,running){const title=message.title||'';
    if(title==='Files changed')return running?t("ui.changing_files"):t("ui.files_updated");
    if(/sync\.sh/.test(title))return running?t("ui.syncing_workspace"):t("ui.workspace_synced");
    if(/--install-extension|\bvsce\s+package\b/.test(title))return running?t("ui.installing_extension"):t("ui.extension_installed");
    if(/\b(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:build|package)\b/.test(title))return running?t("ui.building_project"):t("ui.project_built");
    if(/\b(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:test|check|lint)\b|\bpytest\b/.test(title))return running?t("ui.checking_project"):t("ui.project_checked");
    if(/\bsha256sum\b|\bshasum\b/.test(title))return running?t("ui.verifying_build_files"):t("ui.build_files_verified");
    if(/\bgit\s+(?:status|diff|log)\b/.test(title))return running?t("ui.reviewing_changes"):t("ui.changes_reviewed");
    if(/\b(?:sed|cat|head|tail)\b/.test(title))return running?t("ui.reading_source_code"):t("ui.source_code_reviewed");
    if(/\b(?:rg|grep|find)\b/.test(title))return running?t("ui.searching_files"):t("ui.files_searched");
    if(/\b(?:curl|wget)\b/.test(title))return running?t("ui.checking_service_response"):t("ui.service_response_checked");
    if(/\b(?:python|python3|node)\b/.test(title))return running?t("ui.checking_script"):t("ui.script_checked");
    if(title.startsWith('MCP'))return running?t("ui.checking_tool_data"):t("ui.tool_data_checked");
    return running?t("ui.checking_current_step"):t("ui.current_step_checked");
  }
  function activitySummary(messages){const text=messages.map(item=>item.text||'').join(' ').replace(/\s+/g,' ').trim();const first=text.match(/^.{1,190}?(?:[.!?](?=\s|$)|$)/)?.[0]||text.slice(0,190);return first.length<text.length?first.replace(/[\s,;:]+$/,'')+'…':first;}
  function renderActivity(messages,running){const row=el('div','activityRow'+(running?' running':''));const startedAt=running?(state.turnStartedAt?state.turnStartedAt*1000:state.activityStartedAt||Date.now()):0;row.append(dot('activityDot',running?t("ui.running_for")+formatElapsed(Date.now()-startedAt):t("ui.action_completed"),startedAt),progressCopy('activityText',activitySummary(messages)||(running?t("ui.analyzing_task"):t("ui.step_completed")),running,startedAt));return row;}
  function renderCompactThinking(){const row=el('div','thinkingCompact running');const startedAt=state.turnStartedAt?state.turnStartedAt*1000:state.activityStartedAt||Date.now();row.append(progressCopy('activityText',t("ui.thinking"),true,startedAt));return row;}
  function renderTool(message){const details=el('details','tool');const summary=el('summary','toolSummary');summary.append(el('strong','toolType',toolType(message)),el('span','toolDescription',(message.title==='Files changed'?t('ui.files_updated'):message.title)||t("ui.working")),icon('chevron'));details.append(summary);const input=el('div','toolInput');input.append(el('span','toolLineLabel','IN'),el('pre','toolCommand',message.title||''));details.append(input);if(message.text){const output=el('div','toolOutputRow');output.append(el('span','toolLineLabel','OUT'));if(message.title==='Files changed'){const files=el('div','changedFiles');for(const file of message.text.split('\n').filter(Boolean)){const name=file.split(/[\\/]/).pop()||file;const open=button('changedFile',name,t("ui.open_in_this_window")+file,()=>vscode.postMessage({type:'openFile',path:file}));open.append(el('span','',file));files.append(open);}output.append(files);}else output.append(el('pre','toolOutput',message.text));details.append(output);}return details;}
  function renderToolGroup(messages,note){const key=messages[0].id;const running=[...messages].reverse().find(item=>item.status&&item.status!=='completed'&&item.status!=='failed');const latest=running||messages.at(-1);const failed=!running&&latest.status==='failed';const details=el('details','toolRun'+(running?' running':failed?' failed':''));details.open=state.openToolGroups.has(key);const fill=()=>{if(details.querySelector('.toolRunBody'))return;const body=el('div','toolRunBody');for(const message of messages)body.append(renderTool(message));details.append(body);};if(details.open)fill();details.addEventListener('toggle',()=>{if(details.open){state.openToolGroups.add(key);fill();}else state.openToolGroups.delete(key);});const summary=el('summary','toolRunSummary');const startedAt=running?(running.timestamp?running.timestamp*1000:(state.toolStartedAt.get(key)||Date.now())):0;if(running&&!state.toolStartedAt.has(key))state.toolStartedAt.set(key,startedAt);const durations=messages.map(item=>item.durationMs).filter(value=>typeof value==='number');const duration=durations.length?durations.reduce((total,value)=>total+value,0):null;const tooltip=running?t("ui.running_for")+formatElapsed(Date.now()-startedAt):failed?duration==null?t("ui.execution_failed"):t("ui.failed_after")+formatElapsed(duration):duration==null?t("ui.duration_unavailable"):t("ui.completed_in")+formatElapsed(duration);const noteText=activitySummary(note||[]);summary.append(dot('toolRunDot',tooltip,startedAt),progressCopy('toolRunCurrent',noteText|| (failed?t("ui.check_failed"):toolSummaryText(latest,!!running)),!!running,startedAt),el('span','toolRunCount',String(messages.length)));const chevron=el('span','toolRunChevron');chevron.append(icon('chevron'));summary.append(chevron);details.prepend(summary);return details;}
  function renderMessage(message,durationMs){
    if(message.kind==='divider')return null;
    if(message.kind==='tool')return renderToolGroup([message]);
    const finalAnswer=message.kind==='assistant'&&message.phase==='final_answer';
    const group=el('div','messageGroup '+message.kind+(finalAnswer?' finalAnswer':''));if(message.timestamp&&message.kind==='user')group.append(el('div','messageTime',time(message.timestamp)+t("ui.msk")));
    if(finalAnswer)group.append(el('div','answerDuration',agentLabel(message.provider||'codex')+(durationMs!=null?' · '+t('ui.worked_for')+formatElapsed(durationMs):'')));
    if(message.kind==='assistant'){const label=durationMs==null?t("ui.response_time_unavailable"):t("ui.finished_in")+formatElapsed(durationMs);group.append(dot('messageDot',label));}
    const entry=el('article','entry '+message.kind+(message.phase?' '+message.phase:''));
    if(message.kind==='assistant')entry.append(safeMarkdown(message.html||''));else {
      if(message.images?.length){const attachments=el('div','messageAttachments');for(const image of message.images){const chip=el('div','fileChip imageChip messageAttachment');const preview=state.previews.get(image.path);if(preview){const open=button('filePreview','', t("ui.open")+image.name,()=>{state.lightbox={path:image.path,name:image.name};render();});const thumbnail=el('img','fileThumbnail');thumbnail.src=preview;thumbnail.alt=image.name;open.append(thumbnail);chip.append(open);}else chip.append(el('div','filePreview imageFallback',image.name));const name=el('span','fileChipName',image.name);name.title=image.name;chip.append(name);attachments.append(chip);}entry.append(attachments);}
      if(message.text)entry.append(el('div','userText',message.text));
    }
    group.append(entry);
    if(message.kind==='user'&&message.text){
      const copy=button('copyMessage','',t('ui.copy_message'),()=>vscode.postMessage({type:'copyMessage',messageId:message.id}));
      copy.dataset.messageId=message.id;copy.append(icon('copy'));group.append(copy);
      const status=el('span','screenReaderOnly');status.dataset.copyStatusId=message.id;status.setAttribute('role','status');status.setAttribute('aria-live','polite');group.append(status);
    }
    return group;
  }
  function agentLabel(id){return state.providers.find(agent=>agent.id===id)?.label||id;}
  function providerMenu(){
    const menu=el('div','popMenu modelMenu');menu.setAttribute('role','menu');menu.setAttribute('aria-label',t('ui.choose_agent'));
    menu.append(el('div','menuHeading',t('ui.choose_agent')),el('div','menuEmpty',t('ui.agent_handoff_hint')));
    for(const {id,label} of state.providers){const row=button('modelOption'+(state.provider===id?' selected':''),'',label,()=>{state.menu=null;state.error='';vscode.postMessage({type:'selectProvider',provider:id});render();});row.disabled=state.busy;row.setAttribute('role','menuitemradio');row.setAttribute('aria-checked',String(state.provider===id));row.append(el('span','',label),el('span','',state.provider===id?'✓':''));menu.append(row);}
    menu.addEventListener('keydown',event=>{const rows=[...menu.querySelectorAll('button')];const index=rows.indexOf(document.activeElement);if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();rows[event.key==='Home'?0:event.key==='End'?rows.length-1:(index+(event.key==='ArrowDown'?1:-1)+rows.length)%rows.length]?.focus();}if(event.key==='Escape'){event.preventDefault();state.menu=null;render();app.querySelector('.providerChip')?.focus();}});return menu;
  }
  function modelMenu(){const menu=el('div','popMenu modelMenu');menu.setAttribute('role','dialog');menu.setAttribute('aria-label',t("ui.choose_model"));menu.append(el('div','menuHeading',t("ui.choose_model")));
    if(!state.models.length)menu.append(el('div','menuEmpty',t("ui.models_unavailable")));
    for(const model of state.models){const row=button('modelOption'+(state.model===model.model?' selected':''),'',model.displayName,()=>{state.model=model.model;state.effort=model.defaultEffort;state.menu=null;vscode.postMessage({type:'selectModel',model:state.model,effort:state.effort});render();});row.append(el('span','',model.displayName),el('span','',state.model===model.model?'✓':''));menu.append(row);}
    if((state.models.find(item=>item.model===state.model)?.efforts||[]).length>1)menu.append(button('modelEffortLink',t("ui.select_effort"),t("ui.select_reasoning_effort"),()=>{state.menu='effort';render();}));
    return menu;
  }
  const effortLabels=()=>({none:t("ui.thinking_off"),low:t("ui.low"),medium:t("ui.medium"),high:t("ui.high"),xhigh:t("ui.extra_high"),max:t("ui.maximum"),ultra:t("ui.ultra")});
  function effortMenu(){const menu=el('div','popMenu effortMenu');menu.setAttribute('role','dialog');menu.setAttribute('aria-label',t("ui.choose_effort"));const efforts=state.models.find(item=>item.model===state.model)?.efforts||[];menu.append(el('div','effortCurrent',effortLabels()[state.effort]||state.effort||t("ui.effort")));menu.append(el('div','effortModel',modelName()));const choices=el('div','effortScale');for(const effort of efforts){const selected=effort===state.effort;const option=button('effortStep'+(selected?' selected':''),'',t("ui.effort_label")+(effortLabels()[effort]||effort),()=>{state.effort=effort;state.menu=null;vscode.postMessage({type:'selectModel',model:state.model,effort});render();});option.setAttribute('aria-pressed',String(selected));option.append(el('span','effortStepDot'));choices.append(option);}menu.append(choices);return menu;}
  function menuKeys(menu){menu.addEventListener('keydown',event=>{const rows=[...menu.querySelectorAll('button:not(:disabled)')];const index=rows.indexOf(document.activeElement);if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)&&rows.length){event.preventDefault();rows[event.key==='Home'?0:event.key==='End'?rows.length-1:(index+(event.key==='ArrowDown'?1:-1)+rows.length)%rows.length]?.focus();}if(event.key==='Escape'){event.preventDefault();event.stopPropagation();state.menu=null;render();app.querySelector(state.slashFromPrompt?'.prompt':'.attachButton')?.focus();}});return menu;}
  function loadActions(){vscode.postMessage({type:'loadAgentActions'});}
  function openAgentMenu(fromPrompt=false){state.menu='agent';state.slashFromPrompt=fromPrompt;state.actionQuery=fromPrompt?state.draft.slice(1):'';render();loadActions();if(!fromPrompt)app.querySelector('.agentActionSearch')?.focus();}
  function actionRow(action){
    const selected=action.id==='plan'?state.planning:state.selectedActions.some(item=>item.id===action.id);
    const row=button('addMenuOption nativeAction','',action.description||action.label,()=>{if(/^\/[^\s]*$/.test(state.draft)){state.draft='';persist();}vscode.postMessage({type:'chooseAgentAction',id:action.id});state.menu=null;render();app.querySelector('.prompt')?.focus();});
    row.dataset.agentAction=action.id;row.setAttribute('aria-label',action.label+(action.description?' — '+action.description:''));row.disabled=state.busy;row.setAttribute('aria-pressed',String(selected));
    const copy=el('span','actionCopy');copy.append(el('span','actionLabel',action.label));if(action.description)copy.append(el('span','actionDescription',action.description));row.append(copy,el('span','permissionCheck',selected?'✓':''));return row;
  }
  function actionsStatus(menu){
    if(state.actionsLoading){const loading=el('div','menuEmpty',t('ui.loading'));loading.setAttribute('role','status');menu.append(loading);}
    if(state.actionErrors.length){const error=el('div','menuEmpty',t('ui.features_unavailable'));error.title=state.actionErrors.join('\n');error.setAttribute('role','status');menu.append(error,button('addMenuOption',t('ui.refresh_agent_actions'),t('ui.refresh_agent_actions'),()=>vscode.postMessage({type:'loadAgentActions',refresh:true})));}
  }
  function addMenu(){
    const menu=el('div','popMenu addMenu nativeMenu');menu.setAttribute('aria-label',t('ui.add'));
    const files=button('addMenuOption','',t('ui.add_files'),openPicker);files.append(icon('paperclip'),el('span','',t('ui.add_files')));menu.append(files);
    if(state.provider.startsWith('api-')){menuKeys(menu);return menu;}
    if(state.provider==='codex'){
      for(const action of state.actions.filter(action=>action.group==='controls'))menu.append(actionRow(action));
      const plugins=state.actions.filter(action=>action.group==='plugins');if(plugins.length)menu.append(el('div','menuHeading',t('ui.agent_plugins')));
      for(const action of plugins)menu.append(actionRow(action));actionsStatus(menu);
    }
    menu.append(button('addMenuOption',t('ui.commands_and_skills')+'  /',t('ui.commands_and_skills'),()=>openAgentMenu()));return menuKeys(menu);
  }
  function agentMenu(){
    const menu=el('div','popMenu addMenu agentMenu nativeMenu');menu.setAttribute('aria-label',t('ui.commands_and_skills'));
    if(!state.slashFromPrompt){const search=el('input','historySearch agentActionSearch');search.type='search';search.placeholder=t('ui.search_agent_actions');search.setAttribute('aria-label',t('ui.search_agent_actions'));search.value=state.actionQuery;search.addEventListener('input',()=>{state.actionQuery=search.value;render();});menu.append(search);}
    actionsStatus(menu);
    const query=state.actionQuery.toLocaleLowerCase();const actions=state.actions.filter(action=>(action.label+' '+(action.description||'')).toLocaleLowerCase().includes(query));
    for(const action of actions)menu.append(actionRow(action));
    if(!actions.length&&!state.actionsLoading)menu.append(el('div','menuEmpty',query?t('ui.no_agent_actions_found'):t('ui.no_agent_actions')));
    return menuKeys(menu);
  }
  const permissionOptions=()=>state.provider==='claude'?[
    ['default',t('ui.claude_default'),t('ui.claude_default_detail')],
    ['acceptEdits',t('ui.claude_edits'),t('ui.claude_edits_detail')],
    ['plan',t('ui.agent_plan'),t('ui.claude_plan_detail')],
    ['auto',t('ui.auto'),t('ui.claude_auto_detail')],
    ['dontAsk',t('ui.claude_deny'),t('ui.claude_deny_detail')],
    ['bypassPermissions',t('ui.full_access'),t('ui.files_and_internet_without_restrictions_or_prompts')]
  ]:[
    ['ask',t("ui.ask_for_approval"),t("ui.external_files_and_internet_require_approval")],
    ['approve',t("ui.approve_for_me"),t("ui.ask_only_about_potentially_risky_actions")],
    ['full',t("ui.full_access"),t("ui.files_and_internet_without_restrictions_or_prompts")]
  ];
  const deepseekPermissionOptions=()=>[
    ['ask',t('ui.ask_for_approval'),t('ui.deepseek_ask_detail')],
    ['approve',t('ui.approve_for_me'),t('ui.deepseek_approve_detail')],
    ['full',t('ui.full_access'),t('ui.deepseek_full_detail')]
  ];
  const activePermissionOptions=()=>state.provider.startsWith('cli-')?[
    ['ask',t('ui.ask_for_approval'),t('ui.cli_permission')],
    ['full',t('ui.full_access'),t('ui.cli_full_detail')]
  ]:state.provider==='api-deepseek'?deepseekPermissionOptions():permissionOptions();
  function choosePermission(mode){state.permissionMode=mode;state.menu=null;state.confirmFullAccess=false;persist();vscode.postMessage({type:'setPermissionMode',mode});render();}
  function permissionsMenu(){const menu=el('div','popMenu permissionsMenu');menu.setAttribute('role','menu');menu.append(el('div','menuHeading',t('ui.agent_permissions')));
    for(const [mode,label,detail] of activePermissionOptions()){const row=button('permissionOption'+(state.permissionMode===mode?' selected':''),'',label,()=>{if(['full','bypassPermissions'].includes(mode)&&state.permissionMode!==mode){state.menu=null;state.confirmFullAccess=true;render();return;}choosePermission(mode);});row.setAttribute('role','menuitemradio');row.setAttribute('aria-checked',String(state.permissionMode===mode));const copy=el('span','permissionCopy');copy.append(el('strong','',label),el('small','',detail));row.append(copy,el('span','permissionCheck',state.permissionMode===mode?'✓':''));menu.append(row);}return menu;
  }
  function fullAccessDialog(){const overlay=el('div','overlay');const card=el('section','statusDialog');card.setAttribute('role','dialog');card.setAttribute('aria-modal','true');card.setAttribute('aria-label',t("ui.enable_full_access"));card.append(el('div','statusHead',t("ui.enable_full_access_label")));card.append(el('p','fullAccessWarning',t('ui.agent_full_warning')));const actions=el('div','pendingActions');actions.append(button('smallButton',t("ui.cancel"),t("ui.keep_current_permissions"),()=>{state.confirmFullAccess=false;render();}));actions.append(button('smallButton primary',t("ui.confirm"),t("ui.enable_full_access"),()=>choosePermission(state.provider==='claude'?'bypassPermissions':'full')));card.append(actions);overlay.append(card);return overlay;}
  function imageDialog(){const image=state.lightbox;const overlay=el('div','overlay imageOverlay');overlay.addEventListener('click',event=>{if(event.target===overlay){state.lightbox=null;render();}});const card=el('section','imageDialog');card.setAttribute('role','dialog');card.setAttribute('aria-modal','true');card.setAttribute('aria-label',t("ui.image_preview")+image.name);const head=el('div','imageDialogHead');head.append(el('span','',image.name),button('closeButton','×',t("ui.close_image"),()=>{state.lightbox=null;render();}));card.append(head);const picture=el('img','imageFull');picture.src=state.previews.get(image.path)||'';picture.alt=image.name;card.append(picture);overlay.append(card);return overlay;}
  function openPicker(){state.menu=null;render();vscode.postMessage({type:'filePickerOpen'});}
  function commandMenu(){const menu=el('div','popMenu commandMenu');menu.setAttribute('role','menu');for(const [label,detail,action] of [['/status',t("ui.context_and_limits"),()=>{state.menu=null;state.showStatus=true;render();}],['/model',t("ui.choose_model"),()=>{state.menu='model';render();}],['/new',t("ui.new_session"),()=>vscode.postMessage({type:'new'})]]){const row=button('commandOption','',label,action);row.append(el('strong','',label),el('span','',detail));menu.append(row);}return menu;}
  function statusDialog(){const overlay=el('div','overlay');overlay.addEventListener('click',event=>{if(event.target===overlay){state.showStatus=false;render();}});const card=el('section','statusDialog');card.setAttribute('role','dialog');card.setAttribute('aria-modal','true');card.setAttribute('aria-label',t("ui.context_usage"));const head=el('div','statusHead');head.append(el('strong','',t("ui.context_usage")),button('closeButton','×',t("ui.close_status"),()=>{state.showStatus=false;render();}));card.append(head);card.append(el('div','statusModel',modelName()+(state.effort?' · '+state.effort:'')));
    const usage=state.tokenUsage;const total=usage?.total?.totalTokens;const windowSize=usage?.modelContextWindow;const used=total!=null&&windowSize?Math.min(100,total/windowSize*100):null;
    card.append(el('div','contextNumbers',used===null?t("ui.token_usage_unavailable"):formatTokens(total)+' / '+formatTokens(windowSize)+t("ui.tokens")+Math.round(used)+'%)'));
    const track=el('div','contextTrack');if(used!==null){const fill=el('div','contextFill');fill.style.width=used+'%';track.append(fill);}card.append(track);
    if(usage){const rows=el('div','statusRows');for(const [label,value] of [[t("ui.input"),usage.total?.inputTokens],[t("ui.cached_input"),usage.total?.cachedInputTokens],[t("ui.output"),usage.total?.outputTokens]]){const row=el('div','statusRow');row.append(el('span','',label),el('span','',value==null?'—':formatTokens(value)));rows.append(row);}card.append(rows);}
    const limits=state.limits?.rateLimits;for(const [label,limit] of [[t("ui.5_hour_limit"),limits?.primary],[t("ui.weekly_limit"),limits?.secondary]]){if(!limit)continue;const row=el('div','statusRow');row.append(el('span','',label),el('span','',Math.round(100-Number(limit.usedPercent||0))+t("ui._remaining")));card.append(row);}
    if(state.threadId)card.append(el('div','threadId',t("ui.thread")+state.threadId));overlay.append(card);return overlay;
  }
  function resolveQuestion(question,answer){state.questions=state.questions.filter(item=>item.key!==question.key);vscode.postMessage({type:'answer',key:question.key,...answer});render();}
  function renderQuestion(question){
    const card=el('section','pending');card.setAttribute('role','group');
    if(question.type==='approval'){
      card.append(el('div','pendingTitle',t("ui.approval_required")),el('div','pendingQuestion',question.title==='Run command?'?t("ui.run_command"):question.title||t("ui.apply_file_changes")));
      if(question.summary)card.append(el('div','approvalSummary',question.summary));
      if(question.detail){const detail=String(question.detail);const firstLine=detail.split('\n').find(line=>line.trim())||detail;card.append(el('div','approvalSummary',firstLine.length>160?firstLine.slice(0,157)+'…':firstLine));const full=el('details','approvalMore');full.append(el('summary','',t("ui.show_full_command")),el('pre','approvalDetail',detail));card.append(full);}
      const actions=el('div','pendingActions');const decisions=question.availableDecisions||['decline','accept'];
      if(decisions.includes('decline'))actions.append(button('smallButton',t("ui.decline"),t("ui.decline_action"),()=>resolveQuestion(question,{decision:'decline'})));
      if(decisions.includes('acceptForSession'))actions.append(button('smallButton',t("ui.for_this_session"),t("ui.allow_for_this_session"),()=>resolveQuestion(question,{decision:'acceptForSession'})));
      if(decisions.includes('accept'))actions.append(button('smallButton primary',t("ui.allow"),t("ui.allow_once"),()=>resolveQuestion(question,{decision:'accept'})));
      card.append(actions);return card;
    }
    card.append(el('div','pendingTitle',t("ui.question_from_codex")));
    const answers=question.answers||(question.answers={});
    const actions=el('div','pendingActions');const submit=button('smallButton primary',t("ui.send_answer"),t("ui.send_selected_answers"),()=>resolveQuestion(question,{answers}));
    const update=()=>{submit.disabled=!question.questions.every(item=>String(answers[item.id]||'').trim());};
    for(const item of question.questions){
      const group=el('fieldset','questionGroup');if(item.header)group.append(el('legend','questionHeader',item.header));group.append(el('div','pendingQuestion',item.question||''));
      const options=item.options||[];const radioName='answer-'+question.key+'-'+item.id;
      for(const option of options){const row=el('label','answerOption');const radio=el('input','answerRadio');radio.type='radio';radio.name=radioName;radio.value=option.label;radio.checked=answers[item.id]===option.label;radio.addEventListener('change',()=>{answers[item.id]=option.label;update();});const copy=el('span','answerOptionCopy');copy.append(el('strong','',option.label));if(option.description)copy.append(el('small','',option.description));row.append(radio,copy);group.append(row);}
      if(item.isOther||!options.length){const other=el('input','other');other.type=item.isSecret?'password':'text';other.placeholder=t("ui.custom_answer");other.value=options.some(option=>option.label===answers[item.id])?'':answers[item.id]||'';other.setAttribute('aria-label',t("ui.custom_answer_label")+(item.question||item.header||''));other.addEventListener('input',()=>{for(const radio of group.querySelectorAll('.answerRadio'))radio.checked=false;answers[item.id]=other.value;update();});group.append(other);}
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
    if(state.busy){if(state.reasoningMode==='compact')rows.push({key:'thinking:current',snapshot:[],running:true,build:renderCompactThinking});else{const last=state.messages.at(-1);const activeTool=last?.kind==='tool'&&last.status&&last.status!=='completed'&&last.status!=='failed';const activeNote=last?.kind==='assistant'&&last.phase==='commentary';if(!activeTool&&!activeNote){const summary=last?.kind==='tool'?t("ui.reviewing_results_and_planning_the_next_step"):last?.phase==='final_answer'?t("ui.finishing_response"):t("ui.analyzing_task");rows.push({key:'activity:current',snapshot:last?[last]:[],running:true,build:()=>renderActivity([{text:summary}],true)});}}}
    if(!rows.length)rows.push({key:'empty',snapshot:[],build:()=>{const empty=el('div','empty');empty.append(el('span','emptyMark','✳'));return empty;}});
    rows.forEach((row,index)=>{let current=stream.children[index];if(current?.dataset.key===row.key&&current._language===window.i18n.language&&current._previewCount===state.previews.size&&current._running===row.running&&current._snapshot?.length===row.snapshot.length&&row.snapshot.every((message,i)=>sameMessage(message,current._snapshot[i])))return;const node=row.build();node.dataset.key=row.key;node._snapshot=row.snapshot.map(message=>({...message}));node._running=row.running;node._language=window.i18n.language;node._previewCount=state.previews.size;if(current?.dataset.key===row.key)current.replaceWith(node);else stream.insertBefore(node,current||null);});while(stream.children.length>rows.length)stream.lastElementChild.remove();
    pinTail(stream);
  }
  function render(){
    const oldStream=app.querySelector('.stream');const stream=oldStream||el('section','stream');if(!oldStream)bindStream(stream);stream.setAttribute('role','log');stream.setAttribute('aria-label',t("ui.conversation"));renderMessages(stream);
    const active=document.activeElement;const focusedAction=active?.dataset?.agentAction;const searchCursor=active?.selectionStart;const focusedActionSearch=active?.classList?.contains('agentActionSearch');const focusedPrompt=active?.classList?.contains('prompt');const cursor=focusedPrompt?active.selectionStart:0;
    if(!oldStream)app.append(stream);
    const dock=el('div','dock');for(const question of state.questions)dock.append(renderQuestion(question));if(state.error){const error=el('div','error',state.error);error.setAttribute('role','alert');dock.append(error);}
    if(state.nativeWindows){
      const card=el('section','pending');card.append(el('p','',t('ui.native_history_notice')));
      if(state.draft)card.append(el('p','',t('ui.native_saved_draft')+' '+state.draft));
      const actions=el('div','pendingActions');
      for(const provider of ['codex','claude']){const open=button('smallButton primary',t(provider==='codex'?'ui.native_continue_codex':'ui.native_continue_claude'),t('ui.native_context_draft'),()=>vscode.postMessage({type:'nativeHandoff',provider}));open.disabled=state.busy;actions.append(open);}
      if(state.busy)actions.append(button('smallButton',t('ui.stop'),t('ui.stop'),()=>vscode.postMessage({type:'stop'})));
      card.append(actions);dock.append(card);const old=app.querySelector('.dock');if(old)old.replaceWith(dock);else app.append(dock);
      dockObserver?.disconnect();dockObserver=new ResizeObserver(()=>pinTail(stream));dockObserver.observe(dock);return;
    }
    if(state.menu==='agent')dock.append(agentMenu());if(state.menu==='provider')dock.append(providerMenu());if(state.menu==='model')dock.append(modelMenu());if(state.menu==='effort')dock.append(effortMenu());if(state.menu==='add')dock.append(addMenu());if(state.menu==='commands')dock.append(commandMenu());if(state.menu==='permissions')dock.append(permissionsMenu());
    const composer=el('div','composer '+(state.provider==='claude'?'claudeComposer':'codexComposer'));composer.setAttribute('aria-label',agentLabel(state.provider));if(state.selectedActions.length||state.planning||state.goal){const chips=el('div','fileChips');for(const action of state.selectedActions){const chip=el('span','fileChip');chip.append(el('span','fileChipName',action.label),button('fileRemove','×',t('ui.remove_agent_action')+action.label,()=>vscode.postMessage({type:'removeAgentAction',id:action.id})));chips.append(chip);}if(state.planning)chips.append(el('span','fileChip',t('ui.agent_plan')));if(state.goal){const goal=el('span','fileChip');goal.append(el('span','fileChipName',t('ui.agent_goal')+': '+state.goal),button('fileRemove','×',t('ui.clear_agent_goal'),()=>vscode.postMessage({type:'clearGoal'})));chips.append(goal);}composer.append(chips);}if(state.files.length){const files=el('div','fileChips');for(const file of state.files){const preview=state.previews.get(file.path);const chip=el('div','fileChip'+(file.image?' imageChip':''));if(file.image){const open=button('filePreview','', t("ui.open")+file.name,()=>{if(state.previews.has(file.path)){state.lightbox={path:file.path,name:file.name};render();}});if(preview){const image=el('img','fileThumbnail');image.src=preview;image.alt=file.name;open.append(image);}else open.append(el('span','imageLoading',t('ui.loading')));chip.append(open);}const name=el('span','fileChipName',file.name);name.title=file.name;chip.append(name);const remove=button('fileChipRemove','',t("ui.remove")+file.name,()=>{state.files=state.files.filter(item=>item.path!==file.path);persist();render();});remove.append(icon('close'));chip.append(remove);files.append(chip);}composer.append(files);}
    if(state.provider.startsWith('api-')&&state.provider!=='api-deepseek')dock.append(el('div','localMode',t('ui.api_chat_hint')));
    const prompt=el('textarea','prompt');const sizePrompt=()=>{prompt.style.height='auto';prompt.style.height=Math.min(prompt.scrollHeight,Math.min(320,window.innerHeight*.4))+'px';};prompt.rows=1;prompt.placeholder=state.provider==='claude'?t('ui.claude_prompt'):t("ui.ask_codex_a_question_or_request_changes");prompt.value=state.draft;prompt.setAttribute('aria-label',agentLabel(state.provider)+': '+t('ui.send_message'));prompt.addEventListener('input',()=>{historyPosition=null;historyDraft='';state.draft=prompt.value;persist();sizePrompt();if(!state.provider.startsWith('api-')&&/^\/[^\s]*$/.test(state.draft)){if(state.menu!=='agent'){openAgentMenu(true);}else{state.actionQuery=state.draft.slice(1);render();}}else if(state.slashFromPrompt&&state.menu==='agent'){state.menu=null;render();}});prompt.addEventListener('keydown',event=>{if(event.key==='Tab'&&event.shiftKey&&state.provider==='claude'&&!state.busy){event.preventDefault();const modes=['default','acceptEdits','plan'];choosePermission(modes[(modes.indexOf(state.permissionMode)+1)%modes.length]);return;}if(event.key==='ArrowDown'&&state.menu==='agent'){event.preventDefault();app.querySelector('[data-agent-action]')?.focus();return;}if((event.key==='ArrowUp'||event.key==='ArrowDown')&&!event.shiftKey&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.isComposing&&!state.menu){const direction=event.key==='ArrowUp'?-1:1;const atBoundary=prompt.selectionStart===prompt.selectionEnd&&(direction<0?prompt.selectionStart===0:prompt.selectionEnd===prompt.value.length||(!prompt.value.includes('\n')&&prompt.selectionStart===0));if(atBoundary){if(direction<0&&historyPosition===null)historyDraft=state.draft;const moved=promptHistory.move(promptHistory.entries(state.messages),historyPosition,historyDraft,direction);if(moved){event.preventDefault();historyPosition=moved.position;state.draft=moved.text;prompt.value=moved.text;prompt.setSelectionRange(0,0);if(historyPosition===null)historyDraft='';persist();sizePrompt();sendButton.disabled=!state.draft.trim()&&!state.files.length;return;}}}if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();const choice=state.menu==='agent'&&app.querySelector('[data-agent-action]');if(choice)choice.click();else send();}});composer.append(prompt);
    prompt.addEventListener('input',()=>{sendButton.disabled=!state.busy&&!state.draft.trim()&&!state.files.length;});
    const controls=el('div','controls');const attach=button('controlIcon attachButton','',t("ui.add"),()=>{state.menu=state.menu==='add'?null:'add';render();if(state.menu==='add'&&state.provider==='codex')loadActions();});attach.append(icon('plus'));attach.setAttribute('aria-haspopup','menu');attach.setAttribute('aria-expanded',String(state.menu==='add'||state.menu==='agent'));controls.append(attach);
    const permissionLabel=activePermissionOptions().find(option=>option[0]===state.permissionMode)?.[1]||t("ui.ask_for_approval");const compactPermission={ask:t("ui.ask"),approve:t("ui.auto"),full:t("ui.full_access")}[state.permissionMode]||permissionLabel;const permissions=button('permissionButton','',t("ui.permissions")+permissionLabel,()=>{state.menu=state.menu==='permissions'?null:'permissions';render();});permissions.disabled=state.busy;permissions.dataset.mode=state.permissionMode;permissions.append(icon('shield'),el('span','permissionLabel',compactPermission),icon('chevron'));permissions.setAttribute('aria-expanded',String(state.menu==='permissions'));if(!state.provider.startsWith('api-')||state.provider==='api-deepseek')controls.append(permissions);
    controls.append(el('span','controlSpacer'));
    const providerControl=button('modelChip providerChip','',t('ui.choose_agent'),event=>{state.menu=state.menu==='provider'?null:'provider';render();if(state.menu==='provider'&&event.detail===0)app.querySelector('[role="menuitemradio"][aria-checked="true"]')?.focus();});providerControl.disabled=state.busy;providerControl.append(el('span','modelLabel',agentLabel(state.provider)),icon('chevron'));providerControl.setAttribute('aria-expanded',String(state.menu==='provider'));const composerHeader=el('div','composerHeader');composerHeader.append(providerControl);dock.append(composerHeader);
    const modelControl=button('modelChip','', t("ui.select_model_and_effort"),()=>{state.menu=state.menu==='model'?null:'model';render();});modelControl.disabled=state.busy;modelControl.append(el('span','modelLabel',modelName()+(state.effort?' '+(effortLabels()[state.effort]||state.effort):'')),icon('chevron'));modelControl.setAttribute('aria-expanded',String(state.menu==='model'||state.menu==='effort'));controls.append(modelControl);
    const status=button('statusChip','',state.busy?t("ui.codex_is_working"):t("ui.context_and_limits"),()=>{state.showStatus=true;state.menu=null;render();});status.append(icon('clock'),el('span','',state.busy?t("ui.working"):t("ui.context")));controls.append(status);
    const sendButton=button('send'+(state.busy?' stop':'') ,'',state.busy?t("ui.stop"):t("ui.send_message"),()=>state.busy?vscode.postMessage({type:'stop'}):send());sendButton.append(icon(state.busy?'stop':'up'));sendButton.disabled=!state.busy&&!state.draft.trim()&&!state.files.length;controls.append(sendButton);if(state.provider==='claude'){const commands=button('controlIcon slashIcon','/',t('ui.commands_and_skills'),()=>openAgentMenu());commands.disabled=state.busy;controls.replaceChildren(attach,commands,modelControl,el('span','controlSpacer'),permissions,sendButton);}composer.append(controls);dock.append(composer,el('div','localMode',t("ui.work_locally")));const oldDock=app.querySelector('.dock');if(oldDock)oldDock.replaceWith(dock);else app.append(dock);sizePrompt();dockObserver?.disconnect();dockObserver=new ResizeObserver(()=>pinTail(stream));dockObserver.observe(dock);app.querySelectorAll('.overlay').forEach(layer=>layer.remove());
    pinTail(stream);stream.inert=!!(state.confirmFullAccess||state.lightbox);dock.inert=!!(state.confirmFullAccess||state.lightbox);if(state.showStatus)app.append(statusDialog());if(state.confirmFullAccess){app.append(fullAccessDialog());app.querySelector('.statusDialog button')?.focus();}if(state.lightbox){app.append(imageDialog());app.querySelector('.imageDialog button')?.focus();}if(focusedActionSearch){const search=app.querySelector('.agentActionSearch');search?.focus({preventScroll:true});if(search&&searchCursor!=null)search.setSelectionRange(searchCursor,searchCursor);}if(focusedAction)[...app.querySelectorAll('[data-agent-action]')].find(row=>row.dataset.agentAction===focusedAction)?.focus({preventScroll:true});if(focusedPrompt&&(state.menu!=='agent'||state.slashFromPrompt)&&!state.confirmFullAccess&&!state.lightbox){prompt.focus({preventScroll:true});prompt.setSelectionRange(cursor,cursor);}
  }
  function send(){const text=state.draft.trim();if((!text&&!state.files.length)||state.busy)return;if(state.title==='New chat')state.title=(text||state.files.map(file=>file.name).join(', ')).replace(/\s+/g,' ').slice(0,60);historyPosition=null;historyDraft='';state.draft='';const files=state.files;state.files=[];state.error='';state.menu=null;persist();vscode.postMessage({type:'send',text,files});render();}
  const pendingPaste=new Map();let pasteRequest=0;let pasteKeyTimer;
  function requestNativePaste(files,silent=false){const requestId=++pasteRequest;pendingPaste.set(requestId,files);vscode.postMessage({type:'pasteNativeClipboard',requestId,silent});}
  async function uploadClipboardFiles(files){const provider=state.provider;const payload=[];for(const file of files){if(file.size>50*1024*1024)throw new Error(t('ui.pasted_file_is_too_large_50_mb_limit'));const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||'').split(',')[1]||'');reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});payload.push({name:file.name||'pasted-image.png',mime:file.type,base64});}vscode.postMessage({type:'pasteDataFiles',files:payload,provider});}
  window.addEventListener('message',event=>{const message=event.data||{};
    if(message.type==='messageCopied'){const id=String(message.messageId||'');const button=[...app.querySelectorAll('.copyMessage')].find(item=>item.dataset.messageId===id);if(!button)return;button.title=t('ui.message_copied');button.setAttribute('aria-label',t('ui.message_copied'));button.classList.add('copied');button.replaceChildren(icon('check'));const status=[...app.querySelectorAll('.screenReaderOnly')].find(item=>item.dataset.copyStatusId===id);if(status)status.textContent=t('ui.message_copied');setTimeout(()=>{if(!button.isConnected)return;button.title=t('ui.copy_message');button.setAttribute('aria-label',t('ui.copy_message'));button.classList.remove('copied');button.replaceChildren(icon('copy'));},1400);return;}
    if(message.type==='agentPrompt'&&message.provider===state.provider){state.draft=message.text+(/^\/[^\s]*$/.test(state.draft)?'':state.draft);state.menu=null;persist();render();app.querySelector('.prompt')?.focus();return;}
    if(message.type==='localization'){window.i18n.set(message.localization);render();return;}
    if(message.type==='state'){if(state.threadId!==message.threadId){historyPosition=null;historyDraft='';}state.nativeWindows=message.nativeWindows!==false;window.i18n.set(message.localization);const wasBusy=state.busy;state.messages=message.messages||[];state.busy=!!message.busy;if(state.busy&&!wasBusy)state.activityStartedAt=Date.now();else if(!state.busy)state.activityStartedAt=0;state.turnStartedAt=message.turnStartedAt||0;state.connected=!!message.connected;state.cwd=message.cwd||'';state.threadId=message.threadId||null;switchComposer(message.provider||'codex');state.providers=message.providers||state.providers;state.actions=message.actions||[];state.actionsLoading=!!message.actionsLoading;state.actionErrors=message.actionErrors||[];state.selectedActions=message.selectedActions||[];state.planning=!!message.planning;state.goal=message.goal||null;state.models=message.models||[];state.model=message.model||null;state.effort=message.effort||null;state.tokenUsage=message.tokenUsage||null;state.limits=message.limits||null;state.permissionMode=message.permissionMode||'ask';state.reasoningMode=message.reasoningMode==='detailed'?'detailed':'compact';setAnswerDots(message.showAnswerDots===true);persist();render();}
    if(message.type==='reasoningMode'){state.reasoningMode=message.value==='detailed'?'detailed':'compact';const stream=app.querySelector('.stream');if(stream)renderMessages(stream);}
    if(message.type==='showAnswerDots')setAnswerDots(message.value===true);
    if(message.type==='messages'){state.messages=message.messages||[];const stream=app.querySelector('.stream');if(stream)renderMessages(stream);}
    if(message.type==='question'||message.type==='approval'){state.questions.push(message);render();}
    if(message.type==='questionResolved'){state.questions=state.questions.filter(q=>q.key!==message.key);render();}
    if(message.type==='sendFailed'){state.draft=message.text||state.draft;state.files=message.files||state.files;persist();render();}
    if(message.type==='error'){state.error=message.text||t("ui.unknown_error");render();}
    if(message.type==='files'){const target=message.provider||state.provider;const draft=target===state.provider?state:(composerDrafts[target]||={draft:'',files:[]});for(const file of message.files||[])if(!draft.files.some(item=>item.path===file.path))draft.files.push(file);persist();render();}
    if(message.type==='imagePreview'){state.previews.set(message.path,message.preview);render();}
    if(message.type==='pasteNativeResult'){const files=pendingPaste.get(message.requestId)||[];pendingPaste.delete(message.requestId);if(!message.count&&files.length)void uploadClipboardFiles(files).catch(error=>{state.error=String(error);render();});}
  });
  function fileDrop(event){return [...(event.dataTransfer?.types||[])].some(type=>['files','text/uri-list','codefiles'].includes(type.toLowerCase()));}
  document.addEventListener('dragover',event=>{if(!fileDrop(event))return;event.preventDefault();event.dataTransfer.dropEffect='copy';app.querySelector('.composer')?.classList.add('dropTarget');});
  document.addEventListener('dragleave',event=>{if(!event.relatedTarget)app.querySelector('.composer')?.classList.remove('dropTarget');});
  document.addEventListener('drop',event=>{
    if(!fileDrop(event))return;event.preventDefault();app.querySelector('.composer')?.classList.remove('dropTarget');
    const transfer=event.dataTransfer;const uris=transfer.getData('text/uri-list');
    if(uris.split(/\r?\n/).some(line=>/^(file|vscode-remote):/.test(line))){vscode.postMessage({type:'pasteUris',uris});return;}
    const codeFiles=transfer.getData('CodeFiles');if(codeFiles){try{const paths=JSON.parse(codeFiles);if(Array.isArray(paths)&&paths.every(p=>typeof p==='string')){vscode.postMessage({type:'dropPaths',paths});return;}}catch{}}
    if([...transfer.items].some(item=>item.webkitGetAsEntry?.()?.isDirectory)){state.error=t('ui.drop_files_only');render();return;}
    const files=[...transfer.files];if(files.length)void uploadClipboardFiles(files).catch(error=>{state.error=String(error);render();});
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
