from playwright.sync_api import sync_playwright
from pathlib import Path
import re,os
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
import threading,functools
server=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(SimpleHTTPRequestHandler,directory='docs'))
threading.Thread(target=server.serve_forever,daemon=True).start()
xml=Path("tests/js/medbio.test.mjs").read_text().split('const XML = `')[1].split('`;')[0]
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv("CHROME"),)
 p=b.new_page(reduced_motion="reduce")
 p.set_default_timeout(3500)
 errors=[]
 p.on("pageerror",lambda e:errors.append(str(e)))
 def mock(route):
  u=route.request.url
  if '127.0.0.1' in u or u.startswith("file:"):route.continue_()
  elif 'esearch' in u:route.fulfill(json={"esearchresult":{"idlist":["11111111","22222222"],"count":"2"}})
  elif 'efetch' in u:route.fulfill(body=xml,content_type="application/xml")
  elif 'medbio-sahil-lab.netlify.app' in u:
   assert 'authorization' not in route.request.headers
   assert 'private memo' not in route.request.post_data
   assert len(route.request.post_data_json["records"])==1
   route.fulfill(json={'text':'Example [PMID:11111111]','model':'mock'})
  elif 'api.openai.com' in u:
   assert 'tools' not in route.request.post_data_json
   assert 'private memo' not in route.request.post_data
   assert route.request.headers['authorization']=='Bearer test-key'
   route.fulfill(json={'choices':[{'finish_reason':'stop','message':{'content':'Example [PMID:11111111]'}}]})
  elif 'anthropic.com' in u:
   if 'tools' not in route.request.post_data_json:
    assert 'private memo' not in route.request.post_data
    route.fulfill(json={"stop_reason":"end_turn","content":[{"type":"text","text":"Example [PMID:11111111]"}]})
   elif len(route.request.post_data_json['messages'])==1:
    route.fulfill(json={"stop_reason":"tool_use","content":[{"type":"tool_use","name":"search_pubmed","input":{"query":"example"},"id":"abc"}]})
   else:route.fulfill(json={"stop_reason":"end_turn","content":[{"type":"text","text":'“Background text.” PMID:11111111\nSee PMID:22222222 and PMID:99999999\n<img src=x>'}]})
  else:route.abort()
 p.route("**/*",mock)
 p.goto('http://127.0.0.1:'+str(server.server_port))
 for w in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':w,'height':960})
  assert p.evaluate("document.documentElement.scrollWidth<=innerWidth"), w
  if w==390:assert p.locator("#demo").is_visible()
 p.click("#demo")
 for i in [0,1]:p.locator('[data-save]').nth(i).click()
 p.locator('.open-shelf').first.click()
 assert p.locator('#compare article').count()==2
 p.locator('#compare textarea').first.fill('check study limitations')
 p.click("#matrix")
 assert p.locator("#table-wrap tr").count()==7
 assert "check study limitations" in p.locator("#table-wrap").inner_text()
 p.click("#cards")
 p.click('#close-shelf')
 p.locator('.open-shelf').first.click()
 assert p.locator('#compare textarea').first.input_value()=='check study limitations'
 for i in range(2):p.locator('#compare button').first.click()
 p.click('#close-shelf')
 p.fill('#question','example');p.click('#go')
 p.locator('[data-save]').first.click()
 p.locator('.open-shelf').first.click()
 with p.expect_download() as d:p.click('#ris')
 assert '11111111' in d.value.path().read_text()
 p.locator('#compare textarea').first.fill('private memo')
 p.click('#ask-saved')
 assert p.input_value('#scope')=='saved'
 p.fill('#question','compare methods')
 assert p.input_value('#provider')=='hosted'
 assert not p.locator('#api-key').is_visible()
 p.click('#go')
 p.wait_for_selector('.audit')
 assert p.locator('.audit summary').count()==1
 p.select_option('#scope','auto')
 p.click('#go')
 p.wait_for_selector('.audit')
 assert 'Reviewed PubMed' in p.inner_text('#status')
 p.select_option('#scope','saved')
 p.select_option('#provider','openai')
 p.fill('#api-key','test-key')
 p.click('#go')
 p.wait_for_selector('.audit')
 assert p.locator('.audit summary').count()==1
 assert not p.input_value('#api-key')
 assert p.input_value('#provider')=='openai'
 p.fill('#api-key','remove-on-switch')
 p.select_option('#provider','anthropic')
 assert not p.input_value('#api-key')
 p.select_option('#scope','auto')
 p.fill('#api-key','test-key')
 p.click('#go')
 p.wait_for_selector('.audit')
 assert p.locator('.audit summary').count()==3
 assert p.locator('.prose img').count()==0
 assert 'Retracted paper' in p.locator('.audit').inner_text()
 p.set_viewport_size({'width':390,'height':850})
 assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
 p.click('#forget')
 assert not p.input_value('#api-key')
 assert not errors,errors
 print('Browser checks passed')
 b.close()
server.shutdown()
