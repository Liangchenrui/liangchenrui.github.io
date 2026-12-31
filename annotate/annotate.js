(() => {
  const d = document, store = localStorage, path = location.pathname
  const page = () => ({url: location.href, path, title: d.title})
  const base = 'https://annotate.liangchenrui.com'
  const login = base + '/login?return=' + encodeURIComponent(path)
  const token = 'annotate-token', key = 'annotate-pending', last = 'annotate-last'
  const host = d.body.appendChild(d.createElement('div'))
  host.id = 'site-annotate-root'
  host.hidden = true
  host.style.visibility = 'hidden'
  const root = host.attachShadow({mode:'open'})
  root.innerHTML = `
    <link rel="stylesheet" href="/annotate/annotate.css">
    <div id="box" hidden></div><div id="pins"></div>
    <div id="mark" hidden><span></span></div>
    <aside role="dialog" aria-label="批注面板">
      <header>
        <div class="row"><h2>批注</h2><span id="mode"></span>
          <button id="close" aria-label="关闭批注面板">×</button></div>
        <nav aria-label="批注模式"></nav>
      </header>
      <section></section>
      <footer>
        <div id="status" aria-live="polite"></div>
        <div id="submit" aria-live="polite"></div>
        <div class="row"><small aria-live="polite"></small><button id="logout">退出批注登录</button></div>
      </footer>
    </aside>
    <button id="quote" hidden>批注这段</button>
    <div id="pop" hidden></div>`
  const $ = s => root.querySelector(s)
  $('link').onload = () => {
    host.style.visibility = ''
    if (showing()) { layout(); $('#close').focus({preventScroll:true}) }
  }
  $('link').onerror = () => { close(); host.remove(); delete window.__siteAnnotate }
  const drawer = $('aside'), list = $('section'), pins = $('#pins'), mark = $('#mark')
  const box = $('#box'), pop = $('#pop'), quote = $('#quote'), status = $('#status')
  const submit = $('#submit'), modes = ['element','region','text']
  const names = ['点选元素','框选区域','选中文字']
  const narrow = matchMedia('(max-width:639px)')
  const bounds = el => el.getBoundingClientRect()
  const showing = () => !host.hidden
  const theme = () => getComputedStyle(d.documentElement).colorScheme
  const sync = () => { host.dataset.theme = theme() }
  const observer = new MutationObserver(sync)
  const scheme = matchMedia('(prefers-color-scheme: dark)')
  function add(parent, tag, text='', cls='') {
    const el = d.createElement(tag)
    el.className = cls
    el.textContent = text
    parent.append(el)
    return el
  }
  function button(parent, label, action, cls='') {
    const b = add(parent,'button',label,cls)
    b.onclick = action
    return b
  }
  function link(parent, label, url) {
    add(parent,'a',label).href = url
  }
  let pending, mode, drag, draft, restore, frame, sending = false
  let confirming = false, error = '', timer, generation = 0
  const removed = new Map(), anchors = new Map()
  const read = () => JSON.parse(store[key] || '[]')
  function change(items) {
    store[key] = JSON.stringify(items)
    pending = items
    confirming = false
    error = ''
    render()
  }

  function selector(el) {
    const chain = []
    for (let n=el; n; n=n.parentElement) {
      const tag = n.localName
      if (n.id) {
        const id = ['#'+CSS.escape(n.id), ...chain].join(' > ')
        if (unique(id)) return id
      }
      let i=1
      for (let p=n.previousElementSibling; p; p=p.previousElementSibling)
        if (p.localName===tag) i++
      chain.unshift(tag+':nth-of-type('+i+')')
      const css = chain.join(' > ')
      if (unique(css)) return css
    }
    function unique(css) {
      return d.querySelector(css)===el && d.querySelectorAll(css).length===1
    }
  }
  function capture(el, rect=bounds(el), text=el.innerText || el.textContent, region_selectors=[]) {
    const {width,height,left,top} = rect
    return {
      id: Array.from(crypto.getRandomValues(new Uint32Array(4)), n=>n.toString(16).padStart(8,'0')).join(''),
      page: page(), selector: selector(el), outer_html: el.outerHTML.slice(0,2000),
      text: text.trim().slice(0,1000), rect:{x:left+scrollX,y:top+scrollY,width,height},
      viewport:{width:innerWidth,height:innerHeight,scrollX,scrollY,devicePixelRatio},
      theme: theme(), mode, region_selectors, created_at:new Date().toISOString()
    }
  }
  function common(a,b) {
    while (!a.contains(b)) a=a.parentElement
    return a
  }
  function region(r) {
    const hits = [], inside = []
    for (const el of d.body.querySelectorAll('*')) {
      if (el===host) continue
      const b = bounds(el)
      const w = Math.min(b.right,r.right)-Math.max(b.left,r.left)
      const h = Math.min(b.bottom,r.bottom)-Math.max(b.top,r.top)
      if (w<=0 || h<=0) continue
      hits.push(el)
      if (w*h >= b.width*b.height*.5) inside.push(el)
    }
    const leaves = arr => arr.filter((el,i)=>!arr[i+1] || !el.contains(arr[i+1]))
    const targets = leaves(inside.length ? inside : hits)
    const anchor = targets.length ? targets.reduce(common) : d.body
    return capture(anchor,r,undefined,targets.slice(0,5).map(selector))
  }
  function position(el,x,y) {
    el.style.left = x+'px'
    el.style.top = y+'px'
  }
  function outline(el,r) {
    position(el,r.left,r.top)
    el.style.width = r.width+'px'
    el.style.height = r.height+'px'
    el.hidden = false
  }
  function float(el,r) {
    el.hidden = false
    const {width,height} = bounds(el), panel = bounds(drawer)
    const right = narrow.matches ? innerWidth : innerWidth-panel.width
    const bottom = narrow.matches ? innerHeight-panel.height : innerHeight
    const y = r.bottom+10+height<=bottom ? r.bottom+10 : r.top-height-10
    position(el,Math.max(8,Math.min(r.left,right-width-8)),Math.max(8,Math.min(y,bottom-height-8)))
  }
  function layout() {
    frame = 0
    if (!showing()) return
    const offsets = new Map()
    for (const [item,{line,pin}] of anchors) {
      const el = d.querySelector(item.selector)
      line.hidden = pin.hidden = !el || !el.getClientRects().length
      if (pin.hidden) continue
      const r = bounds(el), offset = offsets.get(el) || 0
      offsets.set(el,offset+28)
      outline(line,r)
      position(pin,Math.max(2,r.left-14)+offset,r.top-12)
    }
    if (!draft && !drag && mode==='element') mark.hidden=true
    if (draft) {
      const {x,y,width,height} = draft.rect
      const r = new DOMRect(x-scrollX,y-scrollY,width,height)
      outline(mark,r)
      float(pop,r)
    } else if (!quote.hidden) selection()
  }
  function schedule() {
    if (showing() && !frame) frame=requestAnimationFrame(layout)
  }
  const resize = new ResizeObserver(schedule)
  const changes = new MutationObserver(schedule)
  function reset() {
    drag = draft = null
    box.style.pointerEvents = ''
    pop.hidden = mark.hidden = quote.hidden = true
    mark.firstChild.textContent = ''
    pop.replaceChildren()
  }
  function setMode(next) {
    reset()
    mode = next
    box.hidden = mode!=='region'
    $('#mode').textContent = names[modes.indexOf(mode)] || '浏览'
    Array.from($('nav').children).forEach((b,i)=>b.setAttribute('aria-pressed',mode===modes[i]))
  }
  modes.forEach((m,i)=>{
    button($('nav'),names[i],()=>setMode(mode===m ? null : m)).title = names[i]+' ('+(i+1)+')'
  })

  function editor(parent,item,edit) {
    const input = add(parent,'textarea')
    input.placeholder = '请输入修改意见，内容不能为空'
    input.setAttribute('aria-label','修改意见')
    input.value = item.comment || ''
    const row = add(parent,'div','','row actions')
    const cancel = () => {
      if (edit) { render(); focusItem(item) }
      else { reset(); $('nav [aria-pressed=true]').focus() }
    }
    button(row,'取消',cancel)
    const save = button(row,'保存',()=>{
      const saved = {...item,comment:input.value.trim()}
      if (!edit) reset()
      change(edit ? pending.map(a=>a===item ? saved : a) : [...pending,saved])
      focusItem(saved)
    },'primary')
    input.oninput = () => { save.disabled = !input.value.trim() }
    input.oninput()
    input.onkeydown = e => {
      if (e.isComposing) return
      if ((e.ctrlKey || e.metaKey) && e.key==='Enter') save.click()
      if (edit && e.key==='Escape') { e.stopPropagation(); cancel() }
    }
    input.focus({preventScroll:true})
  }
  function compose(item) {
    reset()
    draft = item
    box.style.pointerEvents = 'none'
    pop.hidden = false
    editor(pop,item,false)
    layout()
  }
  function selection() {
    if (!showing() || mode!=='text' || draft) return
    const sel = getSelection()
    quote.hidden = true
    if (!sel.rangeCount || !sel.toString().trim()) return
    const range = sel.getRangeAt(0), node = range.commonAncestorContainer
    const el = node.nodeType===1 ? node : node.parentElement
    if (!el || !d.body.contains(el) || el===host) return
    const r = bounds(range)
    const text = sel.toString()
    quote.onmousedown = e => e.preventDefault()
    quote.onclick = () => { compose(capture(el,r,text)); sel.removeAllRanges() }
    float(quote,r)
  }
  d.addEventListener('selectionchange',selection)
  d.addEventListener('mouseup',selection)
  function rectangle(e) {
    return new DOMRect(Math.min(drag.x,e.clientX),Math.min(drag.y,e.clientY),
      Math.abs(drag.x-e.clientX),Math.abs(drag.y-e.clientY))
  }
  box.onpointerdown = e => {
    if (draft || e.button || !e.isPrimary) return
    e.preventDefault()
    box.setPointerCapture(e.pointerId)
    drag = {x:e.clientX,y:e.clientY}
  }
  box.onpointermove = e => { if (drag) outline(mark,rectangle(e)) }
  box.onpointercancel = reset
  box.onpointerup = e => {
    if (!drag) return
    const r = rectangle(e)
    reset()
    if (r.width>=8 && r.height>=8) compose(region(r))
  }
  function hover(e) {
    if (!showing() || mode!=='element' || draft) return
    const el = e.target
    if (el===host || el===d.documentElement) { mark.hidden=true; return }
    const r = bounds(el)
    outline(mark,r)
    const tag = mark.firstChild
    tag.textContent = el.localName+(el.classList.length ? '.'+el.classList[0] : '')
    position(tag,Math.max(0,Math.min(e.clientX-r.left,innerWidth-r.left-tag.offsetWidth-4)),r.top>26 ? -24 : 0)
  }
  addEventListener('pointermove',hover,true)
  addEventListener('click',e=>{
    if (!showing() || e.target===host || !['element','region'].includes(mode)) return
    e.preventDefault()
    e.stopPropagation()
    if (!draft && mode==='element') compose(capture(e.target))
  },true)
  addEventListener('keydown',e=>{
    if (!showing() || e.isComposing || (sending && e.key!=="Escape")) return
    if (e.key==='Escape') {
      if (draft) { reset(); $('nav [aria-pressed=true]').focus() }
      else if (mode) setMode(null)
      else close()
    } else if (!e.altKey && !e.ctrlKey && !e.metaKey && /^[123]$/.test(e.key)) {
      const el = e.composedPath()[0]
      if (!el.matches?.('input,textarea') && !el.isContentEditable) setMode(modes[e.key-1])
    }
  })

  const rows = new Map()
  function focusItem(item) {
    if (!rows.get(item).isConnected) render()
    const b = rows.get(item)
    b.focus({preventScroll:true})
    b.scrollIntoView({block:'nearest'})
  }
  function render() {
    list.replaceChildren()
    pins.replaceChildren()
    anchors.clear()
    rows.clear()
    const groups = new Map()
    for (const [i,item] of pending.entries()) {
      const n = i+1, p = item.page.path
      if (!groups.has(p)) {
        const group = add(list,'div')
        add(group,'h3',p)
        groups.set(p,group)
      }
      const row = add(groups.get(p),'article')
      const jump = () => {
        if (p!==path) {
          const url = new URL(p,location.origin)
          if (url.origin===location.origin) {
            sessionStorage['annotate-focus'] = item.id
            location.assign(url)
          }
          return
        }
        const el = d.querySelector(item.selector)
        if (el) el.scrollIntoView({block:'center'})
        focusItem(item)
      }
      const b = button(row,'',jump,'item')
      rows.set(item,b)
      add(b,'b',n)
      const label = add(b,'span')
      add(label,'small',(item.outer_html.match(/^<([\w-]+)/)?.[1] || '')+' · '+item.text.slice(0,34))
      add(label,'span',item.comment)
      const tools = add(row,'div','','row actions')
      button(tools,'编辑',()=>{
        setMode(null)
        row.replaceChildren()
        editor(row,item,true)
      })
      button(tools,'删除',()=>{
        const undo = button(list,'撤销',()=>{
          clearTimeout(removed.get(undo))
          removed.delete(undo)
          const next = pending.slice()
          next.splice(i,0,item)
          change(next)
          focusItem(item)
        },'undo')
        undo.dataset.number=n
        removed.set(undo,setTimeout(()=>{ removed.delete(undo); undo.remove() },5000))
        const next = pending[i+1], height = row.offsetHeight
        change(pending.filter(a=>a!==item))
        undo.focus()
        if (next && next.page.path===p && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
          rows.get(next).parentElement.animate([{marginTop:height+'px'},{marginTop:'0px'}],
            {duration:150,easing:'ease-out'})
        }
      })
      if (p===path) {
        const line = add(pins,'div','','outline')
        const pin = button(pins,n,jump,'pin')
        pin.setAttribute('aria-label','批注 '+n)
        anchors.set(item,{line,pin})
      }
    }
    if (!pending.length) add(list,'p','选择页面元素、框选区域或选中文字，写下修改意见。')
    for (const undo of removed.keys()) list.append(undo)
    layout()
    footer()
  }
  function feedback(parent,message,retry) {
    add(parent,'p',message)
    if (!store[token]) link(parent,'登录以批注',login)
    else button(parent,'重试',retry,'primary').focus()
  }
  function footer() {
    const n = pending.length
    $('footer small').textContent = '待提交 '+n
    submit.replaceChildren()
    list.inert = sending
    $('nav').inert = sending
    $('#logout').disabled = sending
    if (error && !confirming) feedback(submit,error,send)
    if (confirming) {
      add(submit,'p','将提交 '+n+' 条批注，Codex 会按这些意见修改并直接上线。')
      const row = add(submit,'div','','row actions')
      button(row,'返回修改',()=>{ confirming=false; error=''; footer(); submit.lastChild.focus() }).disabled=sending
      if (error) {
        row.before(add(submit,'p',error))
        button(row,'重试',send,'primary confirm').focus()
      } else {
        const b = button(row,sending?'提交中…':'确认提交',send,'primary confirm')
        b.disabled=sending
        if (!sending) b.focus()
      }
    } else {
      button(submit,'确认提交 ('+n+')',()=>{
        setMode(null)
        confirming=true
        footer()
      },'primary wide').disabled=!n || !store[token]
    }
  }
  async function request(id,body) {
    const url = (store['annotate-endpoint'] || base).replace(/\/$/,'')+'/api/annotations'
    const headers = {Authorization:'Bearer '+store[token]}
    if (body) headers['Content-Type']='application/json'
    const res = await fetch(url+(body?'':'/'+encodeURIComponent(id)),{
      method:body?'POST':'GET', headers, body:JSON.stringify(body),cache:'no-store'
    })
    if (res.status===401) {
      store.removeItem(token)
      throw Error('登录已过期，请重新登录。')
    }
    const raw = await res.text()
    let data
    try { data = JSON.parse(raw) || {} }
    catch { data = {message:raw.slice(0,250)} }
    if (!res.ok) throw Error(data.message || data.error || '请求失败（'+res.status+'）')
    if (!data.status || (body && !data.id)) throw Error('接收端响应不完整')
    return data
  }
  async function send() {
    if (sending || !store[token]) return
    setMode(null)
    const batch = pending
    sending=true
    error=''
    footer()
    try {
      const data = await request(null,{page:page(),annotations:batch,
        client:{ua:navigator.userAgent,submitted_at:new Date().toISOString()}})
      store[last]=data.id
      store['annotate-since']=Date.now()
      removed.clear()
      pending=read().filter(a=>!batch.some(b=>a.id===b.id && a.comment===b.comment))
      store[key]=JSON.stringify(pending)
      confirming=false
      render()
      watch(data)
    } catch (err) {
      error=err instanceof TypeError ? '网络连接失败，请检查网络后重试。' : err.message
      if (!store[token]) confirming=false
    } finally {
      sending=false
      footer()
    }
  }
  function stop() {
    clearTimeout(timer)
    generation++
  }
  function watch(initial) {
    stop()
    const id = store[last], gen = generation
    if (!id || !showing()) return
    const end = Number(store['annotate-since'] || Date.now())+1800000
    function show(label,note) {
      status.replaceChildren()
      add(status,'strong',label)
      add(status,'code',id)
      if (note) add(status,'p',note)
    }
    async function poll(data) {
      try {
        data = data || await request(id)
        if (gen!==generation) return
        const {status:state,note} = data
        if (state==='deployed') {
          show('已上线',note)
          button(status,'重新加载',()=>location.reload())
          return
        }
        if (['failed','forward_failed'].includes(state)) { show('失败',note); return }
        show(initial===data?'已提交':'处理中')
        if (initial===data) setTimeout(()=>{
          if (gen===generation && status.firstChild.textContent==='已提交') show('处理中')
        },1200)
        if (Date.now()+15000<=end) timer=setTimeout(poll,15000)
        else button(status,'刷新状态',()=>watch())
      } catch (err) {
        if (gen!==generation) return
        show('状态查询失败')
        feedback(status,err.message,()=>watch())
        if (!store[token]) footer()
      }
    }
    poll(initial)
  }
  function open() {
    if (showing() || !store[token]) return
    try {
      const payload = store[token].split('.')[0].replace(/-/g,'+').replace(/_/g,'/')
      if (!(JSON.parse(atob(payload)).exp*1000>Date.now())) return
    } catch { return }
    restore=d.activeElement
    pending=read()
    host.hidden=false
    sync()
    observer.observe(d.documentElement,{attributes:true,attributeFilter:['data-theme']})
    scheme.addEventListener('change',sync)
    changes.observe(d.body,{subtree:true,childList:true,attributes:true})
    resize.observe(d.body)
    resize.observe(drawer)
    setMode(sending ? null : 'element')
    render()
    $('#close').focus({preventScroll:true})
    watch()
    const target = pending.find(a=>a.id===sessionStorage['annotate-focus'] && a.page.path===path)
    sessionStorage.removeItem('annotate-focus')
    if (target) rows.get(target).click()
  }
  function close() {
    if (!showing()) return
    stop()
    setMode(null)
    observer.disconnect()
    scheme.removeEventListener('change',sync)
    changes.disconnect()
    resize.disconnect()
    host.hidden=true
    if (!sending) { confirming=false; error='' }
    restore?.focus({preventScroll:true})
  }
  $('#close').onclick=close
  $('#logout').onclick=()=>{
    if (pending.length && !confirm('退出批注登录？待提交的批注将保留在本机。')) return
    store.removeItem(token)
    close()
  }
  addEventListener('storage',e=>{
    if (!showing()) return
    if (e.key===token && !e.newValue) close()
    if (e.key===key && !sending) {
      pending=read()
      confirming=false
      error=''
      render()
    }
    if (e.key===last && e.newValue) watch()
  })
  addEventListener('scroll',schedule,true)
  addEventListener('resize',schedule)
  window.__siteAnnotate={open,close,toggle:()=>showing()?close():open(),isOpen:showing}
})()
