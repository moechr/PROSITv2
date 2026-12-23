"""Zeichnet das Schaubild der README: schaubild.svg (deutsch) und schaubild.en.svg (englisch).

Aufruf aus diesem Ordner: python schaubild.py
Texte stehen deutsch in der Zeichnung, die englischen in EN.
"""
EN = {
    'Fest-WLAN: alles läuft vor Ort, ohne Internet': 'Festival Wi-Fi: everything runs on site, without internet',
    'Bestellen': 'Order',
    'Aufteilen': 'Split',
    'Zubereiten und Bon drucken': 'Prepare and print the ticket',
    'Tisch 4': 'Table 4',
    'Festzelt': 'Beer tent',
    'Bier 0,5l': 'Beer 0.5l',
    'Bratwurstsemmel': 'Sausage roll',
    'fertig': 'done',
    'in Arbeit': 'in progress',
    'Kassieren 21,50 €': 'Pay €21.50',
    'Bestellung': 'Order',
    'WLAN weg?': 'Wi-Fi down?',
    'Weiter bestellen. Das Handy merkt sich': 'Keep taking orders. The phone stores',
    'alles und sendet von selbst nach,': 'everything and resends on its own,',
    'ohne Verlust und ohne Doppelte.': 'with no losses and no duplicates.',
    'Festserver': 'Festival server',
    'App und Datenbank': 'App and database',
    'Jede Station bekommt': 'Every station gets',
    'nur ihren Teil,': 'only its part,',
    'sofort und ohne Neuladen.': 'instantly, without reloading.',
    'POS-Kasse': 'POS till',
    'Abholnr.': 'Pickup',
    'Direktverkauf mit Abholschein': 'Counter sales with pickup slip',
    'Theke': 'Bar',
    'Küche': 'Kitchen',
    '2× Bier 0,5l': '2× Beer 0.5l',
    '1× Bratwurstsemmel': '1× Sausage roll',
    'Tisch 4 · Anna': 'Table 4 · Anna',
    '2× Bier': '2× Beer',
    'Bratwurst-': 'Sausage',
    'semmel': 'roll',
    'Beliebig viele Stationen, Netzwerk- und USB-Drucker': 'Any number of stations, network and USB printers',
    'Verwaltung': 'Administration',
    'Speisekarte, Tische, Personal,': 'Menu, tables, staff, ticket',
    'Bons gestalten, Auswertung:': 'design, reports:',
    'alles im Browser': 'all in the browser',
    'Datensicherung': 'Backup',
    'Automatisch im Intervall,': 'Automatic at intervals,',
    'auf frischem System': 'restorable on a',
    'wiederherstellbar': 'fresh system',
    'Drei Server im Verbund': 'Three-server cluster',
    'Fällt einer aus, übernimmt': 'If one fails, another takes',
    'ein anderer von selbst, mit': 'over by itself, with all',
    'allen Daten': 'the data',
    'Zentrale am Notebook': 'Laptop control centre',
    'Fest zu Hause vorbereiten': 'Prepare the festival at home',
    'und als Festprofil auf den': 'and transfer it to the server',
    'Server übertragen': 'as a festival profile',
    '1× Schnitzel': '1× Schnitzel',
}


def zeichne(DATEI, sprache):
    tr=lambda t: t if sprache=='de' else EN.get(t,t)
    NAVY,INK,MUT,PAPER,LINE,GREEN='#2b3a67','#1d2433','#5a6274','#f4f3ee','#cfd3dd','#0f5c4d'
    TH,KU,GR='#b97700','#b8324a','#2f66b8'
    o=[]
    a=o.append
    def R(x,y,w,h,r=8,f='#fff',s=None,sw=2,x2=''): a(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{f}"'+(f' stroke="{s}" stroke-width="{sw}"' if s else '')+f' {x2}/>')
    def T(x,y,t,z=17,c=INK,b=400,an='start',e=''):
        t=tr(t); a(f'<text x="{x}" y="{y}" font-size="{z}" fill="{c}" font-weight="{b}" text-anchor="{an}" {e}>{t}</text>')
    def P(d,c,w=4,e=''): a(f'<path d="{d}" fill="none" stroke="{c}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round" {e}/>')
    def pf(x,y,r,c): a(f'<path d="M0 0L-15 -8.5V8.5Z" transform="translate({x} {y}) rotate({r})" fill="{c}"/>')
    def nr(x,y,n,t):
        a(f'<circle cx="{x}" cy="{y}" r="16" fill="{NAVY}"/>');T(x,y+6,n,18,'#fff',700,'middle');T(x+26,y+7,t,21,INK,700)
    def haken(x,y,c): P(f'M{x} {y}l5 6l10 -12',c,3.5)
    def drucker(x,y,l,sub):
        R(x+13,y,104,78,2,'#fff',LINE,1.5)
        T(x+65,y+31,l,23,INK,700,'middle','font-family="Consolas,Menlo,monospace"')
        for i,s in enumerate(sub): T(x+65,y+51+i*17,s,14,INK,400,'middle','font-family="Consolas,Menlo,monospace"')
        R(x,y+74,130,42,8,'#2a2f3d');R(x+9,y+79,112,5,2,'#0f131c');a(f'<circle cx="{x+114}" cy="{y+102}" r="4" fill="#4ccb7f"/>')

    R(0,0,1200,985,18,PAPER)
    # Fest-WLAN
    R(20,20,1160,700,16,'#e6eaf6')
    P('M44 49q13 -12 26 0M49 56q8 -7 16 0',NAVY,3);a(f'<circle cx="57" cy="62" r="2.8" fill="{NAVY}"/>')
    T(82,60,'Fest-WLAN: alles läuft vor Ort, ohne Internet',18,NAVY,600)
    nr(60,102,1,'Bestellen');nr(424,102,2,'Aufteilen');nr(776,102,3,'Zubereiten und Bon drucken')

    # Linien
    P('M302 252C360 252 372 288 420 288',NAVY,5);pf(434,289,6,NAVY)
    P('M432 372C376 372 366 420 316 420',NAVY,3);pf(304,420,180,NAVY)
    for y0,y1,c in((280,206,TH),(322,392,KU),(364,578,GR)):
        P(f'M636 {y0}C700 {y0} 690 {y1} 742 {y1}',c,5);pf(758,y1,0,c)
    for y,c in((206,TH),(392,KU),(578,GR)): P(f'M996 {y}H1018',c,5);pf(1032,y,0,c)
    P('M535 566V458',NAVY,4);pf(535,444,-90,NAVY)
    P('M452 440V492Q452 510 434 510H396Q378 510 378 528V752',GREEN,4)

    # Handy
    R(44,134,256,382,30,'#141926');R(54,144,236,362,21,'#fff')
    a(f'<path d="M54 200V165a21 21 0 0 1 21 -21H269a21 21 0 0 1 21 21V200Z" fill="{NAVY}"/>')
    T(72,180,'Tisch 4',22,'#fff',700);T(274,179,'Festzelt',16,'#d5dcf3',400,'end')
    for y,q,n,st,c,ok in((234,'2×','Bier 0,5l','fertig',TH,1),(302,'1×','Schnitzel','in Arbeit',KU,0),(370,'1×','Bratwurstsemmel','fertig',GR,1)):
        R(66,y-20,7,50,3,c);T(84,y,q+' '+tr(n),19,INK,600)
        if ok: haken(85,y+18,GREEN);T(106,y+24,st,16,GREEN,600)
        else:
            a(f'<circle cx="92" cy="{y+18}" r="7" fill="none" stroke="{MUT}" stroke-width="2.5"/>');P(f'M92 {y+14}v4h3',MUT,2);T(106,y+24,st,16,MUT)
        P(f'M66 {y+42}H278','#e6e8ee',1.5)
    R(68,440,208,48,10,GREEN);T(172,471,'Kassieren 21,50 €',19,'#fff',700,'middle')
    T(326,240,'Bestellung',16,NAVY,600);T(326,448,'Status',16,NAVY,600)

    # Offline
    R(44,540,312,156,12,'#fff')
    P('M64 574q14 -13 28 0M70 582q8 -7 16 0','#b8324a',3);P('M66 594L92 562','#b8324a',3.5)
    T(104,584,'WLAN weg?',20,INK,700)
    for i,s in enumerate(('Weiter bestellen. Das Handy merkt sich','alles und sendet von selbst nach,','ohne Verlust und ohne Doppelte.')): T(62,618+i*24,s,16.5,INK)

    # Server
    R(436,246,200,194,16,GREEN);R(436,246,200,194,16,'none','#0a4338',3)
    a('<g transform="translate(497 254) scale(.155)" fill="#f7f7f2"><path d="M107 190a54 54 0 0 1 20 -100a60 60 0 0 1 112 -28a54 54 0 0 1 80 60a48 48 0 0 1 -8 62V385a22 22 0 0 1 -22 22H129a22 22 0 0 1 -22 -22Z"/><path d="M310 205h28a68 68 0 0 1 0 136h-28" fill="none" stroke="#f7f7f2" stroke-width="36"/></g>')
    T(536,347,'Festserver',24,'#fff',700,'middle')
    T(536,374,'App und Datenbank',16.5,'#d9ece6',400,'middle')
    for i in range(5): R(470+i*20,396,11,20,3,'#0a4338')
    for i,c in enumerate(('#7be0a5','#7be0a5')): a(f'<circle cx="{586+i*16}" cy="406" r="4.5" fill="{c}"/>')
    T(424,146,'Jede Station bekommt',16.5,MUT);T(424,168,'nur ihren Teil,',16.5,MUT);T(424,190,'sofort und ohne Neuladen.',16.5,MUT)

    # Kasse
    R(418,570,150,102,10,'#141926');R(425,577,136,88,5,'#fff');R(425,577,136,24,4,NAVY);T(493,594,'POS-Kasse',15,'#fff',600,'middle')
    for i in range(6): R(432+(i%3)*42,607+(i//3)*27,37,22,4,'#e6eaf6')
    R(582,572,84,100,2,'#fff',LINE,1.5);T(624,594,'Abholnr.',14,INK,400,'middle','font-family="Consolas,Menlo,monospace"');T(624,642,'47',42,INK,700,'middle','font-family="Consolas,Menlo,monospace"')
    T(418,700,'Direktverkauf mit Abholschein',16.5,INK,600)

    # Stationen
    for y,n,t,c,ok in((134,'Theke','2× Bier 0,5l',TH,1),(320,'Küche','1× Schnitzel',KU,0),(506,'Grill','1× Bratwurstsemmel',GR,1)):
        R(762,y,234,150,14,'#141926');R(771,y+9,216,132,7,'#fff');a(f'<path d="M771 {y+46}V{y+16}a7 7 0 0 1 7 -7H980a7 7 0 0 1 7 7V{y+46}Z" fill="{c}"/>')
        T(785,y+35,n,20,'#fff',700);T(785,y+77,t,18.5,INK,700);T(785,y+101,'Tisch 4 · Anna',16,MUT)
        R(940,y+88,36,36,7,GREEN if ok else '#fff',None if ok else NAVY,2);haken(950,y+106,'#fff' if ok else NAVY)
        T(785,y+126,'fertig' if ok else 'in Arbeit',16,GREEN if ok else MUT,600)
        drucker(1036,y+14,'Tisch 4',{'Theke':['2× Bier'],'Küche':['Schnitzel'],'Grill':['Bratwurst-','semmel']}[n])
    T(762,686,'Beliebig viele Stationen, Netzwerk- und USB-Drucker',16,INK,600)

    # Rund um den Server
    P('M44 752H1156',GREEN,4)
    W=266
    for i,(h,l,opt) in enumerate((('Verwaltung',['Speisekarte, Tische, Personal,','Bons gestalten, Auswertung:','alles im Browser'],0),('Datensicherung',['Automatisch im Intervall,','auf frischem System','wiederherstellbar'],0),('Drei Server im Verbund',['Fällt einer aus, übernimmt','ein anderer von selbst, mit','allen Daten'],1),('Zentrale am Notebook',['Fest zu Hause vorbereiten','und als Festprofil auf den','Server übertragen'],1))):
        x=28+i*(W+27)
        P(f'M{x+W//2} 752V780',GREEN,4,'stroke-dasharray="1 9"' if opt else '')
        R(x,782,W,180,12,'#fff',GREEN,2,'stroke-dasharray="7 6"' if opt else '')
        ix,iy=x+18,800
        if i in(0,3): R(ix+4,iy,48,32,4,'#fff',NAVY,3);P(f'M{ix} {iy+38}H{ix+56}',NAVY,4)
        if i==0: P(f'M{ix+13} {iy+11}h30M{ix+13} {iy+20}h20',NAVY,3)
        if i==3: P(f'M{ix+28} {iy+24}V{iy+9}m-7 7l7 -7l7 7',NAVY,3)
        if i==1: R(ix+2,iy+6,38,26,4,NAVY);R(ix+40,iy+11,15,16,2,'#fff',NAVY,3)
        if i==2:
            R(ix,iy,20,38,4,GREEN);R(ix+25,iy,20,38,4,'#fff',GREEN,3);R(ix+50,iy,20,38,4,'#fff',GREEN,3)
            for q,cc in((ix+5,'#fff'),(ix+30,GREEN),(ix+55,GREEN)): P(f'M{q} {iy+10}h10M{q} {iy+18}h10',cc,2.5)
        if opt: T(x+W-16,iy+18,'optional',16,MUT,400,'end')
        T(x+18,870,h,20,INK,700)
        for k,s in enumerate(l): T(x+18,897+k*23,s,16.5,INK)
    titel='So arbeitet PROSIT: Eine Bestellung für Tisch 4 geht vom Handy über den Festserver aufgeteilt an Theke, Küche und Grill, jede Station druckt ihren Bon, der Status kommt aufs Handy zurück.' if sprache=='de' else 'How PROSIT works: an order for table 4 goes from the phone via the festival server, split up, to bar, kitchen and grill; every station prints its ticket and the status returns to the phone.'
    svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 985" width="1200" height="985" role="img" aria-labelledby="t" font-family="-apple-system,\'Segoe UI\',\'Noto Sans\',Helvetica,Arial,sans-serif"><title id="t">'+titel+'</title>\n'+'\n'.join(o)+'\n</svg>\n'
    open(DATEI,'w',encoding='utf-8',newline='\n').write(svg)


zeichne('schaubild.svg', 'de')
zeichne('schaubild.en.svg', 'en')
