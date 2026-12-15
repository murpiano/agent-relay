(function(){
  const t = window.i18n.t;
  const vscode=acquireVsCodeApi();
  const app=document.getElementById('app');
  const saved=vscode.getState()||{};
  const state={connectedAgents:[],agentMenuId:null,agentAnchor:null,modelsOpen:null,providers:[{id:'codex',label:'Codex'},{id:'claude',label:'Claude'}],account:null,limits:null,threads:[],sections:[],nextCursor:null,loading:false,error:'',cwdPath:'',activeThreadId:null,query:'',scope:saved.scope||'workspace',scopeOpen:false,accountOpen:true,sessionsOpen:true,searchOpen:false,menuThreadId:null,menuFolderId:null,menuUp:false,settingsOpen:false,reasoningOpen:false,reasoningMode:'compact',showAnswerDots:false};
  const el=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
  function button(cls,label,title,click){const node=el('button',cls,label);node.type='button';node.title=title;node.setAttribute('aria-label',title);node.addEventListener('click',click);return node;}
  function icon(name){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','16');svg.setAttribute('height','16');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.8');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');const shapes={chevron:['M6 9l6 6 6-6'],back:['M19 12H5','m12 19-7-7 7-7'],search:['M11 3a8 8 0 1 0 0 16a8 8 0 1 0 0-16','m17 17 4 4'],refresh:['M20 11a8 8 0 1 0-2 6','M20 4v7h-7'],folder:['M3 6h7l2 2h9v11H3z'],plus:['M12 5v14','M5 12h14'],import:['M12 3v12','m7 10 5 5 5-5','M4 19h16'],more:['M5 12h.01','M12 12h.01','M19 12h.01']};for(const d of shapes[name]||[]){const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d',d);svg.append(path);}return svg;}
  const title=thread=>(thread.name||thread.preview||t("ui.new_session")).trim().replace(/\s+/g,' ');
  const sortedSections=()=>[...state.sections].sort((a,b)=>a.name.localeCompare(b.name,window.i18n.locale,{sensitivity:'base',numeric:true}));
  function persist(){vscode.setState({scope:state.scope});}
  function scopeLabel(){return state.scope==='workspace'?t("ui.this_workspace"):state.scope==='all'?t("ui.all_workspaces"):state.sections.find(section=>section.id===state.scope.slice(7))?.name||t("ui.all_workspaces");}
  function selectScope(value,keyboard){state.scope=value;state.scopeOpen=false;state.menuFolderId=null;persist();render();if(keyboard)app.querySelector('.scopeButton')?.focus();}
  function date(seconds){return new Intl.DateTimeFormat(window.i18n.locale,{timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(seconds*1000))+t("ui.msk");}
  function relative(seconds){const minutes=Math.max(0,Math.floor((Date.now()/1000-seconds)/60));return minutes<1?t('ui.now'):minutes<60?t('time.minutes_ago',{count:minutes}):minutes<1440?t('time.hours_ago',{count:Math.floor(minutes/60)}):t('time.days_ago',{count:Math.floor(minutes/1440)});}
  function heading(label,open,toggle){const row=button('sideHeading','',t("ui.toggle")+label,toggle);row.setAttribute('aria-expanded',String(open));row.append(icon('chevron'),el('span','',label));return row;}
  function usage(window,label){
    const group=el('div','usageGroup');const row=el('div','usageRow');const percent=window?Math.max(0,Math.min(100,100-Number(window.usedPercent||0))):null;
    row.append(el('span','',label),el('span','',percent===null?'—':Math.round(percent)+'%'));group.append(row);
    const bar=el('div','usageTrack');if(percent!==null){const fill=el('div','usageFill');fill.style.width=percent+'%';bar.append(fill);}group.append(bar);
    if(window?.resetsAt)group.append(el('div','resetTime',t("ui.resets")+date(window.resetsAt)));
    return group;
  }
  function option(label,type,extra){const item=button('threadMenuAction',label,label,()=>{state.menuThreadId=null;state.menuFolderId=null;render();vscode.postMessage({type,...extra});});item.setAttribute('role','menuitem');return item;}
  function threadItem(thread){
    const item=el('div','threadItem');
    const agents=el('div','threadAgents');
    const toggle=button('toolIcon threadAgent','',t('ui.choose_agent')+' · '+title(thread),event=>{
      state.agentAnchor=event.currentTarget.getBoundingClientRect();state.agentMenuId=state.agentMenuId===thread.id?null:thread.id;state.menuThreadId=null;state.menuFolderId=null;render();
      if(state.agentMenuId)app.querySelector('.agentMenu [role="menuitem"]')?.focus({preventScroll:true});
    });
    toggle.dataset.agentThread=thread.id;toggle.setAttribute('aria-haspopup','menu');toggle.setAttribute('aria-expanded',String(state.agentMenuId===thread.id));const logo=el('img','agentRelayLogo');logo.src=window.agentRelayLogo;logo.alt='';logo.setAttribute('aria-hidden','true');toggle.append(logo);agents.append(toggle);
    if(state.agentMenuId===thread.id){
      const menu=el('div','threadMenu agentMenu');menu.setAttribute('role','menu');menu.setAttribute('aria-label',t('ui.choose_agent'));menu.append(el('div','threadMenuCaption',t('ui.choose_agent')));
      for(const agent of state.connectedAgents.filter(agent=>agent.enabled)){
        if(agent.id.startsWith('api-')){
          const models=(agent.models||[]).filter(model=>model.enabled);
          if(models.length)menu.append(el('div','threadMenuCaption',agent.label));
          for(const model of models){const choice=button('threadMenuAction agentChoice',model.label,agent.label+' · '+model.label,()=>{closeAgentMenu();vscode.postMessage({type:'openLinkedNative',threadId:thread.id,provider:agent.id,model:model.id});});choice.setAttribute('role','menuitem');menu.append(choice);}
          continue;
        }
        const choice=button('threadMenuAction agentChoice','',agent.label,()=>{closeAgentMenu();vscode.postMessage({type:'openLinkedNative',threadId:thread.id,provider:agent.id});});choice.setAttribute('role','menuitem');
        if(window.providerIcons?.[agent.id]){const image=el('img');image.src=window.providerIcons[agent.id];image.alt='';choice.append(image);}choice.append(el('span','',agent.label));menu.append(choice);
      }
      if(!state.connectedAgents.some(agent=>agent.enabled&&(!agent.id.startsWith('api-')||agent.models.some(model=>model.enabled))))menu.append(el('div','threadMenuCaption',t('ui.agents_empty')));
      const manage=button('threadMenuAction agentChoice',t('ui.manage_agents'),t('ui.manage_agents'),()=>{state.agentMenuId=null;state.settingsOpen=true;render();app.querySelector('.settingsBack')?.focus();});manage.setAttribute('role','menuitem');menu.append(el('div','menuDivider'),manage);
      menu.addEventListener('keydown',event=>{const choices=[...menu.querySelectorAll('[role="menuitem"]')];const index=choices.indexOf(document.activeElement);if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();choices[(index+(event.key==='ArrowDown'?1:-1)+choices.length)%choices.length]?.focus();}if(event.key==='Home'||event.key==='End'){event.preventDefault();choices[event.key==='Home'?0:choices.length-1]?.focus();}if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeAgentMenu();}});
      const anchor=state.agentAnchor;menu.style.left=Math.max(4,Math.min(anchor.left,window.innerWidth-240))+'px';menu.style.top=anchor.bottom+'px';item.append(menu);
      requestAnimationFrame(positionAgentMenu);
    }
    item.append(agents);const row=button('threadRow'+(state.activeThreadId===thread.id?' active':''),'',t("ui.open")+title(thread)+' · '+(state.providers.find(agent=>agent.id===thread.provider)?.label||thread.provider||'Codex'),()=>vscode.postMessage({type:'openThread',threadId:thread.id}));row.append(el('span','sessionDot',thread.provider==='claude'?'C':'●'),el('span','threadTitle',title(thread)),el('span','threadAge',thread.updatedAt?relative(thread.updatedAt):''));item.append(row);
    if(thread.id.startsWith('claude:')&&!thread.contextLinked)return item;
    const menuButton=button('threadMenuButton','',t("ui.chat_options")+title(thread),event=>{state.menuUp=event.currentTarget.getBoundingClientRect().bottom>window.innerHeight-Math.min(400,190+state.sections.length*27);state.menuThreadId=state.menuThreadId===thread.id?null:thread.id;state.menuFolderId=null;render();});menuButton.append(icon('more'));menuButton.setAttribute('aria-haspopup','menu');menuButton.setAttribute('aria-expanded',String(state.menuThreadId===thread.id));item.append(menuButton);
    if(state.menuThreadId===thread.id){const menu=el('div','threadMenu'+(state.menuUp?' openUp':''));menu.setAttribute('role','menu');if(thread.contextLinked)menu.append(option(t('ui.context_unlink'),'unlinkNative',{threadId:thread.id}));if(thread.id.startsWith('claude:')){item.append(menu);return item;}menu.append(el('div','menuDivider'));menu.append(option(t("ui.rename"),'renameThread',{threadId:thread.id}),option(t("ui.duplicate"),'duplicateThread',{threadId:thread.id}),option(t("ui.export"),'exportThread',{threadId:thread.id}));menu.append(el('div','menuDivider'));menu.append(el('div','threadMenuCaption',t("ui.move_to_folder")));if(thread.sectionId)menu.append(option(t("ui.no_folder"),'moveThread',{threadId:thread.id,sectionId:null}));for(const section of state.sections)if(section.id!==thread.sectionId)menu.append(option(section.name,'moveThread',{threadId:thread.id,sectionId:section.id}));menu.append(el('div','menuDivider'));menu.append(option(t("ui.delete_chat"),'deleteThread',{threadId:thread.id}));item.append(menu);}
    return item;
  }
  function scopeMenu(){const menu=el('div','scopeMenu');menu.id='session-scope-menu';menu.setAttribute('role','listbox');menu.setAttribute('aria-label',t("ui.show_chats"));const choices=[['workspace',t("ui.this_workspace")],['all',t("ui.all_workspaces")],...sortedSections().map(section=>['folder:'+section.id,section.name])];for(const [value,label] of choices){const row=button('scopeOption','',label,event=>selectScope(value,event.detail===0));row.setAttribute('role','option');row.setAttribute('aria-selected',String(state.scope===value));row.append(el('span','scopeOptionLabel',label),el('span','scopeCheck',state.scope===value?'✓':''));menu.append(row);}menu.addEventListener('keydown',event=>{const options=[...menu.querySelectorAll('.scopeOption')];const current=options.indexOf(document.activeElement);if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();options[(current+(event.key==='ArrowDown'?1:-1)+options.length)%options.length]?.focus();}if(event.key==='Home'||event.key==='End'){event.preventDefault();options[event.key==='Home'?0:options.length-1]?.focus();}if(event.key==='Escape'){event.preventDefault();state.scopeOpen=false;render();app.querySelector('.scopeButton')?.focus();}});return menu;}
  function settingsSelect(id, label, value, options, onChange) {
    const row=el('div','settingsOption reasoningOption');
    const labelNode=el('span','settingsOptionTitle',label);labelNode.id=id+'-label';row.append(labelNode);
    const selected=options.find(option=>option[0]===value)?.[1]||value;
    const select=button('reasoningButton','',label+': '+selected,event=>{
      state.reasoningOpen=state.reasoningOpen===id?false:id;render();
      if(state.reasoningOpen&&event.detail===0)app.querySelector('#'+id+'-menu [aria-selected="true"]')?.focus();
    });
    select.id=id+'-button';select.append(el('span','',selected),icon('chevron'));
    select.setAttribute('aria-haspopup','listbox');select.setAttribute('aria-expanded',String(state.reasoningOpen===id));
    select.setAttribute('aria-controls',id+'-menu');select.setAttribute('aria-labelledby',labelNode.id+' '+select.id);row.append(select);
    if(state.reasoningOpen===id){
      const menu=el('div','reasoningMenu');menu.id=id+'-menu';menu.setAttribute('role','listbox');menu.setAttribute('aria-labelledby',labelNode.id);
      for(const [optionValue,optionLabel] of options){
        const choice=button('reasoningChoice','',optionLabel,()=>{
          state.reasoningOpen=false;onChange(optionValue);render();document.getElementById(id+'-button')?.focus();
        });
        choice.setAttribute('role','option');choice.setAttribute('aria-selected',String(value===optionValue));
        choice.append(el('span','',optionLabel),el('span','scopeCheck',value===optionValue?'✓':''));menu.append(choice);
      }
      menu.addEventListener('keydown',event=>{
        const choices=[...menu.querySelectorAll('.reasoningChoice')];const current=choices.indexOf(document.activeElement);
        if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();choices[(current+(event.key==='ArrowDown'?1:-1)+choices.length)%choices.length]?.focus();}
        if(event.key==='Home'||event.key==='End'){event.preventDefault();choices[event.key==='Home'?0:choices.length-1]?.focus();}
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation();state.reasoningOpen=false;render();document.getElementById(id+'-button')?.focus();}
      });row.append(menu);
    }
    return row;
  }
  function renderSettings(){
    const page=el('section','settingsPage');
    const header=el('div','settingsHeader');const back=button('toolIcon settingsBack','',t('ui.back_to_chats'),()=>{state.settingsOpen=false;state.reasoningOpen=false;render();});back.append(icon('back'));header.append(back,el('h1','settingsTitle',t('ui.settings')));page.append(header);
    const section=el('section','settingsSection');section.append(el('h2','settingsSectionTitle',t('ui.chat')));
    section.append(settingsSelect('language',t('ui.language'),window.i18n.setting,[['auto',t('ui.follow_vs_code')],['en','English'],['ru','Русский']],value=>vscode.postMessage({type:'setLanguage',value})));
    page.append(section);
    const agents=el('section','settingsSection');agents.append(el('h2','settingsSectionTitle',t('ui.agents')));
    for(const agent of state.connectedAgents){
      const group=el('div','settingsOption');const row=el('div','connectedAgent');
      const enabled=el('input','answerDotsToggle');enabled.type='checkbox';enabled.id='enabled-'+agent.id;enabled.checked=agent.enabled;enabled.setAttribute('aria-label',t('ui.agent_enabled',{agent:agent.label}));enabled.addEventListener('change',()=>vscode.postMessage({type:'toggleAgent',agentId:agent.id,enabled:enabled.checked}));row.append(enabled,el('span','settingsOptionTitle agentName',agent.label));
      row.append(button('reasoningButton agentDetail',t('ui.agent_detail'),t('ui.agent_detail_for',{agent:agent.label}),()=>vscode.postMessage({type:'agentDetail',agentId:agent.id})),button('toolIcon','⚙',t('ui.agent_settings',{agent:agent.label}),()=>vscode.postMessage({type:'configureAgent',agentId:agent.id})),button('toolIcon','×',t('ui.agent_remove',{agent:agent.label}),()=>vscode.postMessage({type:'removeAgent',agentId:agent.id})));group.append(row);
      if(agent.id.startsWith('api-')){
        const toggle=button('reasoningButton',t('ui.agent_models')+' ('+agent.models.filter(model=>model.enabled).length+'/'+agent.models.length+')',t('ui.agent_models'),()=>{state.modelsOpen=state.modelsOpen===agent.id?null:agent.id;render();});toggle.id='models-'+agent.id;toggle.setAttribute('aria-expanded',String(state.modelsOpen===agent.id));group.append(toggle);
        if(state.modelsOpen===agent.id){const list=el('div','agentModelList');for(const model of agent.models){const label=el('label','reasoningChoice');const check=el('input','answerDotsToggle');check.type='checkbox';check.id='model-'+agent.id+'-'+model.id;check.checked=model.enabled;check.disabled=!agent.enabled;check.addEventListener('change',()=>vscode.postMessage({type:'toggleModel',agentId:agent.id,modelId:model.id,enabled:check.checked}));label.append(check,el('span','agentName',model.label));const modelRow=el('div','connectedAgent');modelRow.append(label,button('toolIcon','×',t('ui.agent_remove',{agent:model.label}),()=>vscode.postMessage({type:'removeModel',agentId:agent.id,modelId:model.id})));list.append(modelRow);}group.append(list);}
      }
      agents.append(group);
    }
    if(!state.connectedAgents.length)agents.append(el('p','agentHelp',t('ui.agents_empty')));
    const add=button('reasoningButton',t('ui.add_agent'),t('ui.add_agent'),()=>vscode.postMessage({type:'addAgent'}));agents.append(add);
    agents.append(button('reasoningButton',t('ui.vscode_language'),t('ui.vscode_language'),()=>vscode.postMessage({type:'setDisplayLanguage'})));page.append(agents);
    if(state.error){const error=el('div','error',state.error);error.setAttribute('role','alert');page.append(error);}
    app.append(page);
  }
  function render(){
    const active=document.activeElement;const focusedSearch=active?.classList?.contains('historySearch');const cursor=focusedSearch?active.selectionStart:0;
    app.replaceChildren();
    if(state.settingsOpen){const focusedId=active?.id;renderSettings();if(focusedId)document.getElementById(focusedId)?.focus();return;}
    const account=el('section','accountBlock');account.append(heading(t("ui.account_usage"),state.accountOpen,()=>{state.accountOpen=!state.accountOpen;render();}));
    if(state.accountOpen){
      const table=el('table','agentUsageTable');table.setAttribute('aria-label',t('ui.usage_remaining'));
      const head=el('thead');const header=el('tr');for(const label of [t('ui.agent_name'),'5h','7d']){const cell=el('th','',label);cell.scope='col';header.append(cell);}head.append(header);table.append(head);
      const body=el('tbody');
      for(const agent of state.connectedAgents){
        const row=el('tr');const name=el('th','',agent.label);name.scope='row';name.title=agent.label;row.append(name);
        const value=agent.enabled?state.usage?.[agent.id]:null;
        const hint=!agent.enabled?t('ui.agent_disabled'):value?.unavailable?t('ui.usage_failed'):t('ui.usage_unknown');
        if(Number.isFinite(value?.balance)){
          const cell=el('td','',new Intl.NumberFormat(window.i18n.locale,{maximumFractionDigits:2}).format(value.balance)+' '+(value.unit==='credits'?t('ui.usage_credits'):value.unit));cell.colSpan=2;cell.title=t('ui.usage_balance');row.append(cell);
        }else for(const percent of [value?.five,value?.seven]){const cell=el('td','',Number.isFinite(percent)?Math.round(percent)+'%':'—');cell.title=Number.isFinite(percent)?t('ui.usage_remaining'):hint;row.append(cell);}
        body.append(row);
      }
      table.append(body);account.append(table,el('div','usageCaption',t('ui.usage_remaining')));
      if(!state.connectedAgents.length)account.append(el('p','agentHelp',t('ui.agents_empty')));
    }
    app.append(account);
    const sessions=el('section','sessionsBlock');sessions.append(heading(t("ui.session_manager"),state.sessionsOpen,()=>{state.sessionsOpen=!state.sessionsOpen;render();}));
    if(state.sessionsOpen){
      const newRow=el('div','newSessionRow');newRow.append(button('newSession',t("ui._new_session"),t("ui.open_new_session_in_editor_tab"),()=>vscode.postMessage({type:'new'})));sessions.append(newRow);
      const subheading=el('div','sessionSubheading');subheading.append(el('span','', t("ui.local_chats")),el('span','spacer'));const addFolder=button('toolIcon','',t("ui.create_folder"),()=>vscode.postMessage({type:'createFolder'}));addFolder.append(icon('plus'));subheading.append(addFolder);const importChat=button('toolIcon','',t("ui.import_chat"),()=>vscode.postMessage({type:'importThread'}));importChat.append(icon('import'));subheading.append(importChat);sessions.append(subheading);
      const toolbar=el('div','sessionToolbar');
      const search=button('toolIcon','',t("ui.search_chats"),()=>{state.searchOpen=!state.searchOpen;render();if(state.searchOpen)app.querySelector('.historySearch')?.focus();});search.append(icon('search'));toolbar.append(search);
      const selectedSection=state.scope.startsWith('folder:')?state.sections.find(section=>section.id===state.scope.slice(7)):null;
      const scope=button('scopeButton'+(selectedSection?' folderSelected':''),'',t("ui.show_chats_label")+scopeLabel(),event=>{state.scopeOpen=!state.scopeOpen;state.menuThreadId=null;state.menuFolderId=null;render();if(state.scopeOpen&&event.detail===0)app.querySelector('.scopeOption[aria-selected="true"]')?.focus();});scope.append(icon('folder'),el('span','',scopeLabel()),icon('chevron'));scope.setAttribute('aria-haspopup','listbox');scope.setAttribute('aria-expanded',String(state.scopeOpen));scope.setAttribute('aria-controls','session-scope-menu');toolbar.append(scope);if(state.scopeOpen)toolbar.append(scopeMenu());
      if(selectedSection){const manage=button('toolIcon scopeFolderMore','',t("ui.folder_options")+selectedSection.name,()=>{state.menuFolderId=state.menuFolderId===selectedSection.id?null:selectedSection.id;state.scopeOpen=false;state.menuThreadId=null;render();});manage.append(icon('more'));manage.setAttribute('aria-haspopup','menu');manage.setAttribute('aria-expanded',String(state.menuFolderId===selectedSection.id));toolbar.append(manage);if(state.menuFolderId===selectedSection.id){const menu=el('div','threadMenu scopeFolderMenu');menu.setAttribute('role','menu');menu.append(option(t("ui.rename_folder"),'renameFolder',{sectionId:selectedSection.id}),option(t("ui.delete_folder"),'deleteFolder',{sectionId:selectedSection.id}));toolbar.append(menu);}}
      toolbar.append(el('span','spacer'));
      const refresh=button('toolIcon','',t("ui.refresh_sessions"),()=>vscode.postMessage({type:'refresh'}));refresh.append(icon('refresh'));toolbar.append(refresh);
      sessions.append(toolbar);
      if(state.searchOpen){const search=el('input','historySearch');search.type='search';search.placeholder=t("ui.search_sessions");search.value=state.query;search.setAttribute('aria-label',t("ui.search_sessions"));search.addEventListener('input',()=>{state.query=search.value;render();});sessions.append(search);}
      const found=state.threads.filter(thread=>(state.scope==='all'||state.scope==='workspace'&&thread.cwd===state.cwdPath||state.scope.startsWith('folder:')&&thread.sectionId===state.scope.slice(7))&&title(thread).toLocaleLowerCase().includes(state.query.toLocaleLowerCase()));
      const list=el('div','historyList');
      if(!found.length)list.append(el('div','emptyList',state.loading?t("ui.loading_sessions"):t("ui.no_sessions_found")));
      for(const thread of found)list.append(threadItem(thread));
      sessions.append(list);
      if(state.nextCursor){const more=button('moreSessions',state.loading?t("ui.loading"):t("ui.show_more"),t("ui.load_more_sessions"),()=>vscode.postMessage({type:'loadMore'}));more.disabled=state.loading;sessions.append(more);}
    }
    app.append(sessions);
    if(state.error){const error=el('div','error',state.error);error.setAttribute('role','alert');app.append(error);}
    if(focusedSearch){const current=app.querySelector('.historySearch');if(current){current.focus();current.setSelectionRange(cursor,cursor);}}
  }
  window.addEventListener('message',event=>{const message=event.data||{};if(message.type==='state'){window.i18n.set(message.localization);state.usage=message.usage||{};state.account=message.account||null;state.limits=message.limits||null;state.threads=message.threads||[];state.providers=message.providers||state.providers;state.connectedAgents=message.connectedAgents||[];state.sections=message.sections||[];if(message.sectionsLoaded&&state.scope.startsWith('folder:')&&!state.sections.some(section=>section.id===state.scope.slice(7))){state.scope='all';persist();}state.nextCursor=message.nextCursor||null;state.loading=!!message.loading;state.error=message.error||'';state.cwdPath=message.cwdPath||'';state.activeThreadId=message.activeThreadId||null;state.reasoningMode=message.reasoningMode==='detailed'?'detailed':'compact';state.showAnswerDots=message.showAnswerDots===true;render();}if(message.type==='openSettings'){state.settingsOpen=!state.settingsOpen;state.reasoningOpen=false;render();if(state.settingsOpen)app.querySelector('.reasoningButton')?.focus();}});
  function positionAgentMenu(){
    const trigger=[...app.querySelectorAll('[data-agent-thread]')].find(button=>button.dataset.agentThread===state.agentMenuId);const menu=app.querySelector('.agentMenu');if(!trigger||!menu)return;
    const anchor=trigger.getBoundingClientRect();const rect=menu.getBoundingClientRect();menu.style.left=Math.max(4,Math.min(anchor.left,window.innerWidth-rect.width-4))+'px';menu.style.top=Math.max(4,Math.min(anchor.bottom+rect.height>window.innerHeight-4?anchor.top-rect.height:anchor.bottom,window.innerHeight-rect.height-4))+'px';
  }
  function closeAgentMenu(){const id=state.agentMenuId;state.agentMenuId=null;render();[...app.querySelectorAll('[data-agent-thread]')].find(button=>button.dataset.agentThread===id)?.focus();}
  function closeMenus(){if(state.agentMenuId){state.agentMenuId=null;render();}if(!state.reasoningOpen&&!state.scopeOpen&&!state.menuThreadId&&!state.menuFolderId)return;state.reasoningOpen=false;state.scopeOpen=false;state.menuThreadId=null;state.menuFolderId=null;render();}
  document.addEventListener('click',event=>{const target=event.target;let changed=false;if(state.agentMenuId&&!target.closest('.agentMenu,.threadAgent')){state.agentMenuId=null;changed=true;}if(state.reasoningOpen&&!target.closest('.reasoningButton,.reasoningMenu')){state.reasoningOpen=false;changed=true;}if(state.scopeOpen&&!target.closest('.scopeMenu,.scopeButton')){state.scopeOpen=false;changed=true;}if((state.menuThreadId||state.menuFolderId)&&!target.closest('.threadMenu,.threadMenuButton,.scopeFolderMore')){state.menuThreadId=null;state.menuFolderId=null;changed=true;}if(changed)render();});
  window.addEventListener('blur',closeMenus);
  window.addEventListener('resize',()=>{if(state.agentMenuId)closeAgentMenu();});
  document.addEventListener('scroll',event=>{if(state.agentMenuId&&!event.target.closest?.('.agentMenu'))positionAgentMenu();},true);
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&state.reasoningOpen){const id=state.reasoningOpen;state.reasoningOpen=false;render();document.getElementById(id+'-button')?.focus();return;}if(event.key==='Escape'&&state.settingsOpen){state.settingsOpen=false;render();return;}if(event.key==='Escape'&&(state.menuThreadId||state.menuFolderId||state.scopeOpen)){state.menuThreadId=null;state.menuFolderId=null;state.scopeOpen=false;render();}});
  render();vscode.postMessage({type:'ready'});
})();
