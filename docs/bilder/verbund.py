"""Zeichnet die Skizze zum ausfallsicheren Betrieb: verbund.svg (deutsch) und verbund.en.svg (englisch).

Aufruf aus diesem Ordner: python verbund.py
Texte stehen deutsch in der Zeichnung, die englischen in EN.
"""
EN = {
    'Normalbetrieb': 'Normal operation',
    'Ein Server fällt aus': 'One server fails',
    'Er kommt zurück': 'It comes back',
    'führt': 'leads',
    'Reserve': 'standby',
    'ausgefallen': 'failed',
    'eine Adresse': 'one address',
    'Ein Server führt. Jede Bestellung': 'One server leads. Every order is',
    'liegt sofort auf mindestens einem': 'immediately stored on at least',
    'zweiten.': 'one other server.',
    'Die beiden anderen sind die Mehrheit': 'The other two form the majority and',
    'und wählen nach rund 20 Sekunden': 'elect a new leader after about 20',
    'einen neuen. Die Handys puffern so lange.': 'seconds. Phones buffer until then.',
    'Er holt die fehlenden Daten von selbst': 'It catches up on missing data by',
    'nach und ist wieder Reserve.': 'itself and is a standby again.',
    'Niemand muss eingreifen.': 'Nobody has to step in.',
}


def zeichne(DATEI, sprache):
    tr=lambda t: t if sprache=='de' else EN.get(t,t)
    NAVY,INK,MUT,PAPER,GREEN,RED='#2b3a67','#1d2433','#5a6274','#f4f3ee','#0f5c4d','#b8324a'
    o=[];a=o.append
    def R(x,y,w,h,r=8,f='#fff',s=None,sw=2,e=''): a(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{f}"'+(f' stroke="{s}" stroke-width="{sw}"' if s else '')+f' {e}/>')
    def T(x,y,t,z=17,c=INK,b=400,an='start'):
        t=tr(t); a(f'<text x="{x}" y="{y}" font-size="{z}" fill="{c}" font-weight="{b}" text-anchor="{an}">{t}</text>')
    def P(d,c,w=4,e=''): a(f'<path d="{d}" fill="none" stroke="{c}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round" {e}/>')
    def pf(x,y,r,c): a(f'<path d="M0 0L-13 -7.5V7.5Z" transform="translate({x} {y}) rotate({r})" fill="{c}"/>')
    R(0,0,1200,560,18,PAPER)
    W=373
    for i,(h,rollen,cap) in enumerate((
     ('Normalbetrieb',('fuehrt','kopie','kopie'),('Ein Server führt. Jede Bestellung','liegt sofort auf mindestens einem','zweiten.')),
     ('Ein Server fällt aus',('aus','fuehrt','kopie'),('Die beiden anderen sind die Mehrheit','und wählen nach rund 20 Sekunden','einen neuen. Die Handys puffern so lange.')),
     ('Er kommt zurück',('kopie','fuehrt','kopie'),('Er holt die fehlenden Daten von selbst','nach und ist wieder Reserve.','Niemand muss eingreifen.')))):
        x=20+i*(W+20.5);R(x,20,W,520,14,'#e6eaf6')
        a(f'<circle cx="{x+36}" cy="54" r="16" fill="{NAVY}"/>');T(x+36,60,i+1,18,'#fff',700,'middle');T(x+62,61,h,21,INK,700)
        L=rollen.index('fuehrt');cx=[x+72,x+186.5,x+301]
        for k,r in enumerate(rollen):
            if r=='kopie':
                u,v=cx[L]+(14 if k>L else -14),cx[k];P(f'M{u} 146C{u} {100 if abs(k-L)==1 else 84} {v} {100 if abs(k-L)==1 else 84} {v} 132',GREEN,4);pf(v,144,90,GREEN)
        P(f'M{x+186.5} 352V322'+(f'Q{x+186.5} 306 {x+170} 306H{cx[L]+16}Q{cx[L]} 306 {cx[L]} 290V286' if L==0 else 'V286'),NAVY,5);pf(cx[L],274,-90,NAVY)
        for k,r in enumerate(rollen):
            X=cx[k]-48;F=r=='fuehrt'
            if r=='aus': R(X,146,96,124,12,'none',MUT,2.5,'stroke-dasharray="7 6"')
            else: R(X,146,96,124,12,GREEN if F else '#fff',GREEN,3)
            c='#fff' if F else MUT if r=='aus' else GREEN
            T(cx[k],176,'Server '+str(k+1),16.5,c,700,'middle')
            if r=='aus': P(f'M{cx[k]-13} 194l26 26m0 -26l-26 26',RED,5)
            else: P(f'M{cx[k]-24} 198h48M{cx[k]-24} 211h48M{cx[k]-24} 224h30',c,4)
            T(cx[k],254,{'fuehrt':'führt','kopie':'Reserve','aus':'ausgefallen'}[r],15.5,c,600 if F else 400,'middle')
        for k in range(3):
            X=x+186.5-66+k*48;R(X,356,36,58,7,'#141926');R(X+4,362,28,44,3,'#fff');P(f'M{X+9} 372h18M{X+9} 381h12',NAVY,3)
        if i==0: T(x+204,340,'eine Adresse',16,NAVY,600)
        for k,l in enumerate(cap): T(x+20,458+k*25,l,17)
    t='Drei Server im Verbund: Server 1 führt, 2 und 3 halten Kopien. Fällt Server 1 aus, übernimmt Server 2. Kehrt Server 1 zurück, wird er wieder Reserve.'
    if sprache!='de': t='Three servers as a cluster: server 1 leads, 2 and 3 hold copies. If server 1 fails, server 2 takes over. When server 1 returns, it becomes a standby again.'
    open(DATEI,'w',encoding='utf-8',newline='\n').write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 560" width="1200" height="560" role="img" aria-labelledby="t" font-family="-apple-system,\'Segoe UI\',\'Noto Sans\',Helvetica,Arial,sans-serif"><title id="t">'+t+'</title>\n'+'\n'.join(o)+'\n</svg>\n')


zeichne('verbund.svg', 'de')
zeichne('verbund.en.svg', 'en')
