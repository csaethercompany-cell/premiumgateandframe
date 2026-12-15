import re, json
def load(name):
    s=open('ui/brand/'+name).read()
    s=re.sub(r'<title>.*?</title>','',s)
    s=re.sub(r'\s(width|height)="1024"','',s,count=2)
    s=s.replace('role="img" aria-label="Liquid"','{{A}}')
    s=re.sub(r'id="([^"]+)"',r'id="{{P}}\1"',s)
    s=re.sub(r'url\(#([^)]+)\)',r'url(#{{P}}\1)',s)
    s=re.sub(r'href="#([^"]+)"',r'href="#{{P}}\1"',s)
    s=s.replace('#FF3D9A','{{L}}').replace('#2F7BFF','{{R}}')
    s=re.sub(r'>\s+<','><',s).strip()
    return s
n=load('liquid-normal.svg')
a='<g clip-path="url(#{{P}}ncav)">'; assert n.count(a)==1
n=n.replace(a,a+'<g id="{{P}}liquid">',1)
d='<circle cx="668" cy="292" r="26"'; i=n.index(d)
n=n[:i].replace('</g><circle','</g></g><circle') if False else n
# close liquid group right before the droplet circles
j=n.rindex('</g>',0,i); n=n[:j]+'</g></g>'+n[j+4:]
i=n.index(d); n=n[:i]+'<g id="{{P}}droplet">'+n[i:].replace('</svg>','</g></svg>')
out={'liquid':load('liquid-liquid.svg'),'normal':n,'proBlack':load('liquid-professional-black.svg'),'proWhite':load('liquid-professional-white.svg')}
open('ui/logo-data.js','w').write('/* The Liquid marks, from the logo set (ui/brand). Made by a script: {{P}} becomes a unique id prefix,\n * {{L}} and {{R}} the edge light colours, {{A}} the accessibility label. */\nwindow.LIQUID_MARKS = '+json.dumps(out, indent=1)+';\n')
print({k:len(v) for k,v in out.items()})
