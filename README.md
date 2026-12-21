# Projeler

SAP sistemlerini ve VPN profillerini tek pencerede toplayan küçük bir uygulama. SAP GUI'yi tek tıkla açar, VPN'e bağlanır. Windows için yazıldı, Mac sürümü de var ([aşağıda](#mac)). İki biçimde kullanılır: tek başına `Projeler.exe` ya da VS Code paneli. İkisi aynı koddan çıkar.

## İndirme

[Releases](../../releases/latest) sayfasından `Projeler.exe` dosyasını indirip çift tıklayın, kurulum gerekmez. Uygulama imzasız olduğu için Windows uyarı gösterebilir: **Daha fazla bilgi → Yine de çalıştır**. Akıllı Uygulama Denetimi açık bilgisayarda Windows yeni exe'yi tamamen engelleyebilir, o zaman kaynaktan açın (Node.js gerekir): `node exe/baslat.js`.

Hazır exe'yi çalıştırmak istemeyen kendisi derleyebilir.

## Kaynaktan derleme

Windows'ta Node.js x64 ile (yayındaki exe 24.16.0 ile derlendi, başka sürümle denenmedi):

```
git clone https://github.com/aaeren/projeler.git
cd projeler/exe
npm install
cd ..
node exe/derle.js
```

Sonuç `dist\Projeler.exe`. Derlemeden, doğrudan kaynaktan çalıştırmak için `node exe/baslat.js` yeter. Derlenen dosya yayındakiyle bayt bayt aynı çıkmaz, çünkü exe derleme klasörünün yolunu içerir.

## Mac

Tek uygulama: [Releases](../../releases) sayfasındaki en yeni `-mac` sürümünden `Projeler-mac.zip` dosyasını indirip açın, çıkan `Projeler.app` dosyasını Uygulamalar klasörüne taşıyın. Google Chrome ya da Edge kurulu olmalı, Node.js gerekmez. Apple ve Intel işlemcide çalışır, macOS 13.5 ya da üstü ister.

Uygulama Apple hesabıyla imzalı olmadığı için macOS ilk açılışta engeller: Sistem Ayarları > Gizlilik ve Güvenlik > **Yine de Aç**. Yeni sürüm kurunca erişilebilirlik iznini de yeniden vermek gerekebilir.

Kaynaktan çalıştırmak için Node.js 18 ya da üstü gerekir, `npm install` gerekmez:

```
git clone -b mac https://github.com/aaeren/projeler.git
cd projeler
open Projeler.command
```

Sonraki açılışlarda Finder'da `Projeler.command` dosyasına çift tıklayın. Depoyu zip olarak indirirseniz macOS dosyayı engelleyebilir, `git clone` ile indirilende engel çıkmaz.

| Konu | Mac'te |
|---|---|
| SAP GUI | SAP GUI for Java açılır (`/Applications/SAP Clients`, en yeni sürüm). Bağlantı `~/Library/Preferences/SAP/SAPGUILandscape.xml` dosyasından bulunur. Orada kayıt yoksa adresin portundan çıkarılır: 443**NN** ve 80**NN** için 32**NN**. Başka portta tahmin edilmez. |
| SAP girişi | Panel önce sistemden tek seferlik giriş bileti alır (ADT servisi açık olmalı), SAP GUI şifre sormadan açılır ve şifreyi görmez. Sistem şifreyi kabul etmezse SAP GUI hiç açılmaz. Bilet alınamazsa şifre SAP GUI'ye komut satırından verilir. O durumda içinde `&`, `%`, `+`, `=`, `/`, boşluk, tırnak ya da Türkçe harf varsa verilmez, panelden kopyalayıp yapıştırırsınız. |
| VPN | FortiClient ve Check Point'e otomatik girer ([aşağıda](#macte-vpn)). GlobalProtect'te düğme yalnızca programı açar. |
| VPN kodu | iPhone'a gelen SMS kendiliğinden okunur ([aşağıda](#iphonea-gelen-kod)). |
| Şifreler | Dosyada AES-256-GCM ile şifreli durur, anahtarı Anahtar Zinciri'ndedir ([aşağıda](#macte-şifreler)). |
| Durum ve günlük | `~/Library/Application Support/Projeler` |
| Yok | Telefon bağlantısı, VS Code eklentisi (Mac'te denenmedi). |

### Mac'te şifreler

Anahtar, Anahtar Zinciri'ndeki **Projeler VPN** kaydıdır. Aynı Mac hesabında çalışan programlar bu kaydı okuyabilir. Kayıt silinirse şifreler açılmaz, yeniden girilir. Gerisi Windows'takiyle aynı: [Şifreler](#şifreler).

### Mac'te VPN

**FortiClient** (SSL VPN). Bir kez hazırlık ister:

1. Bağlantıyı FortiClient'tan bir kez elle kurun. macOS ağ uzantısı ve VPN izinlerini o sırada sorar.
2. Panelde **Bağlan**'a basın. macOS erişilebilirlik izni ister: Sistem Ayarları > Gizlilik ve Güvenlik > Erişilebilirlik listesinde panelin söylediği adı (**Projeler**, **Terminal** ya da **osascript**) açın. Panel izni görünce kendiliğinden devam eder.

Bu izin geniştir: verdiğiniz addan çalışan her betik ekrandaki pencereleri okuyup kullanabilir. Vermek istemezseniz VPN'e elle bağlanın, panelin geri kalanı izinsiz çalışır. Tarayıcıdan giriş yapan (SSO) ve IPsec bağlantılarda otomatik giriş yoktur.

**Check Point**. Panel programın komut satırını (`trac`) kullanır, aynı izin yalnızca kodu kendiliğinden okumak için gerekir. Bağlantı Check Point'te tanımlı olmalı. Program şifreyi sorarsa oraya yazılır. Sormayan sürümde komut satırından verilir, bağlanırken kısa bir süre aynı Mac'te çalışan programlar görebilir.

[Aşağıdaki](#otomatik-bağlanma) kurallar Mac'te de geçerlidir: şifre ve kod birer kez gider, başarısız denemeden sonra sormadan yeniden denenmez, sertifika değişirse şifre gönderilmez.

### iPhone'a gelen kod

Kod SMS ile geliyorsa, iPhone SMS'leri Mac'e ilettiğinde panel kodu okuyup girer. Kablo gerekmez, bir kez ayarlanır:

1. Mac'teki **Mesajlar**'a iPhone'daki Apple hesabıyla girin.
2. iPhone'da Ayarlar > Uygulamalar > Mesajlar > **Metin Mesajı İletme** listesinde bu Mac'i açın.
3. Mac'te Mesajlar'ın bildirimleri ve önizlemesi açık kalsın, bağlanırken Rahatsız Etmeyin kapalı olsun.

Panel kodu ekranda beliren bildirimden okur, bunun için yukarıdaki erişilebilirlik izni gerekir. Bildirimleri açmak istemezseniz panelin çalıştığı programa **Tam Disk Erişimi** verebilirsiniz, o zaman kod Mesajlar'ın kendi kaydından okunur. İkisi de yoksa kodu elle yazarsınız. E-postayla gelen kod da bildirimi ekranda görünürse okunur.

Yalnızca giriş başladıktan sonra gelen mesajlara bakılır, içerik hiçbir yere yazılmaz.

### Mac'te ne denendi

GitHub'ın Mac makinelerinde (Apple ve Intel işlemci) sınanıyor:

- **FortiClient**: gerçek programla (ücretsiz FortiClient VPN 7.4.3, macOS 26), sahte VPN sunucusuna karşı. Bağlanma, kesme, yanlış şifre, kod, bildirimden kod okuma, Türkçe harfli şifre ve ad, değişen sertifika.
- **Check Point**: yalnızca programın taklidiyle. **Gerçek Check Point ile henüz denenmedi.**
- **SAP GUI**: doğru dosya ve komutla açıldığı sahte bir programla görüldü. **Gerçek SAP GUI for Java ile giriş henüz denenmedi.** Açılmazsa ayrıntı `~/Library/Logs/sapgui.log` dosyasındadır.
- **iPhone**: kod, macOS 15 ve 26'da ekrandaki bildirimden okundu, ama bildirimi bir deneme programı gönderdi. Gerçek bir iPhone ile henüz denenmedi.

Kendiniz denemek için (gerçek ayarlara dokunmaz): `node --test test.js` ve `node exe/dene.js` (Node 22 ya da üstü ister).

## Neye erişir

Windows için; Mac'teki farklar yukarıda.

| Konu | Ne yapar | Nerede |
|---|---|---|
| Ağ | Kayıtlı SAP sunucularına ulaşılıyor mu diye bakar, FortiClient girişinden önce VPN sunucusunun sertifikasını okur. Panel 127.0.0.1'de, rastgele portta ve anahtarla çalışır. Telemetri ve otomatik güncelleme yoktur. | `cekirdek.js`, `forti.ps1`, `exe/uygulama.js` |
| Şifreler | SAP ve VPN şifreleri dosyada Windows DPAPI ile şifreli durur, yalnızca aynı Windows hesabı açabilir ([aşağıda](#şifreler)). SAP şifresi SAP GUI'ye komut satırından verilir. | `cekirdek.js` |
| Pano | Kopyala düğmesine basılınca kullanıcı adını ya da şifreyi panoya yazar. Panoyu okumaz. | `cekirdek.js` |
| SMS kodu | Windows bildirim veritabanından, yalnızca Telefon Bağlantısı'nın mesaj bildirimlerini okur. Bağlanma sırasında. | `forti.ps1` |
| E-posta kodu | Klasik Outlook'un gelen kutusundaki yeni mailleri okur. Bağlanma sırasında. | `forti.ps1` |
| Çalıştırdıkları | SAP GUI, FortiClient, Check Point, Outlook, Edge ya da Chrome, VS Code ve PowerShell (`-ExecutionPolicy Bypass`, yalnızca bu depodaki betikler). | `cekirdek.js`, `vpn-ortak.js` |

## Şifreler

SAP şifreleri `~/.sap-mcp/systems.json`, VPN şifreleri `~/.sap-mcp/vpn/vpn.json` dosyasında, `passwordEnc` alanında şifreli durur. Dosyayı ele geçiren biri bunları açamaz. Sizin hesabınızda çalışan programlar ise açabilir.

- **Kopyalama.** Listede satırın üstüne gelince iki simge çıkar: biri kullanıcıyı, öbürü şifreyi panoya kopyalar. Klasör satırlarının menüsünde VPN şifresi de vardır. Şifre Windows'un pano geçmişine (Win+V) ve başka cihazlarla eşitlenen panoya girmez, ama siz başka bir şey kopyalayana kadar panoda kalır.
- **Eski sürümden geçiş.** 1.5.0 ve öncesi SAP şifrelerini düz metin yazıyordu. Böyle bir dosya kendiliğinden çevrilmez: SAP sistemleri sekmesindeki **Şifrele** düğmesi dosyayı ve panelin `backup` klasörüne aldığı yedekleri çevirir, dosyaya `"sifreli": true` yazar. Kendi aldığınız kopyalara dokunulmaz.
- **Claude.** `systems.json` dosyasını MCP sunucusu (abap-mcp-unified) da okuyorsa `passwordEnc` alanını tanıyan sürümü gerekir, şifrelemeden önce bütün projelerde güncelleyin. Eski sürümüyle Claude SAP'a bağlanamaz (yanlış şifreyle giriş denenmez).
- `"sifreli": true` yazan dosyaya sonradan elle düz metin şifre eklenirse panel açılınca o da şifrelenir. `env:DEGISKEN_ADI` olduğu gibi kalır, çünkü şifrenin kendisi değildir. `saprouter` adresinin içindeki şifre de aynı şekilde `saprouterEnc` alanına geçer.
- Başka bilgisayarda, Windows yeniden kurulunca ya da Windows şifrenizi bir yönetici sıfırlarsa kayıtlı şifreler açılmaz, yeniden girilir. Bu yüzden şifreleri bir şifre yöneticisinde de tutun. Açılamayan şifreyle SAP'a giriş denenmez.

## VS Code paneli

VS Code içinde klasör, SAP GUI ve VPN paneli. `Ctrl+Alt+P` ile ya da sol alttaki **Projeler** düğmesiyle açılır; klasörsüz açılan pencerede ve `projects` klasörünün kendi penceresinde kendiliğinden gelir. Masaüstündeki **Projeler** simgesi bu pencereyi açar.

- Sol ikon çubuğundaki **Projeler** simgesi aynı klasörleri yan listede gösterir: tıklayınca açılır, yanındaki düğmeler SAP şifresini kopyalar ve SAP GUI'yi açar, sağ tıkta diğer seçenekler var.
- Klasörler diskten okunur: `projects/musteri`, `urun`, `kisisel` ve kökteki diğerleri.
- SAP sistemleri `~/.sap-mcp/systems.json` dosyasındadır, MCP sunucusu da aynı dosyayı okur. `gui` alanı (isteğe bağlı) SAP Logon kaydının adıdır; boşsa adrese göre bulunur.
- VPN profilleri `~/.sap-mcp/vpn/vpn.json` dosyasındadır. `passwordEnc` alanını PowerShell'de okumak için: `ConvertTo-SecureString $profil.passwordEnc`.
- Her kayıttan önce `~/.sap-mcp/backup` içine yedek alınır, son 10 yedek tutulur.
- FortiClient ve Check Point profillerinde **Bağlan** düğmesi girişi kendisi yapar (aşağıda). GlobalProtect'te düğme yalnızca programı açar.

## Otomatik bağlanma

Profilin kullanıcısı ve şifresi panelde kayıtlıysa **Bağlan** VPN programını açar, bağlantıyı seçer, giriş yapar. Kod gerekiyorsa VS Code'un üst kısmında sorar. SAP GUI düğmesi de VPN kapalıysa bağlanıp açmayı önerir.

Kod SMS ya da e-postayla geliyorsa kendiliğinden okunur, kutuya elle yazmak da mümkündür:

- SMS: telefon Windows'taki **Telefon Bağlantısı** uygulamasına bağlı ve mesaj bildirimleri açıkken, gelen bildirimden. Paneldeki "Telefon açık" bununla ilgili değildir, o Claude'un telefon bağlantısıdır.
- E-posta: klasik Outlook'un gelen kutusundan. Profilde kod "E-posta" seçiliyse ve Outlook kapalıysa bağlanmadan önce simge durumunda açılır (en çok 60 saniye beklenir) ve açık kalır. Açılamazsa bağlanma yine sürer, kod elle girilir. Outlook açılırken eşitlenen eski mailler kod sayılmaz: yalnızca bağlanma başladıktan sonra gelenlere bakılır (sunucu saati için 30 saniye pay).
- Yalnızca Connect'ten sonra gelen mesajlara bakılır, içerik hiçbir yere yazılmaz. Başarılı girişten sonra kodu gönderen kaydedilir ve bir daha yalnızca ondan gelen kabul edilir. Emin olunmayan mesaj kullanılmaz.
- Profildeki "Girişte kod istiyor mu?" seçimi nereye bakılacağını belirler. "Hayır" seçiliyken sunucu yine de kod sorarsa ikisine de bakılır, "Uygulama"da hiçbirine bakılmaz.

Müşteri hesabı kilitlenmesin diye:

- Bir basışta şifre ve kod en fazla birer kez gider, kendiliğinden tekrar yoktur.
- Deneme başarısız olursa aynı şifreyle yeniden denemeden önce sorar. Yeni şifre kaydedilince bu kilit kalkar.
- Seçili bağlantı, kullanıcı adı ve şifre uzunluğu ekrandan doğrulanmadan Connect'e basılmaz.
- FortiClient: sunucunun sertifikası ilk bağlantıda kaydedilir, programın sertifika uyarısı buna göre kendiliğinden onaylanır. Sertifika değişir ve yenisi doğrulanamazsa şifre gönderilmez, sorulur.
- FortiClient (Windows): şifrede ğ, ş, ı, € gibi harf varsa gönderilmez, çünkü program otomatik girişte bunları bozuyor.

Kayıtlar `%LOCALAPPDATA%\Projeler\vpn-durum.json` dosyasında: sertifikalar, kodu gönderenler ve başarısız son denemeler. Şifre burada yoktur.

### Check Point'in huyları

Hepsi gerçek programla, sahte sunucuya karşı görüldü. Kurallar bunlardan çıkıyor:

- Kod 70 saniyede girilmezse ya da bağlantı koparsa program her 60 saniyede bir **kendisi yeniden girer**, her giriş yeni SMS demektir. Bu yüzden kod 60 saniyede gelmezse vazgeçilir ve başarısız her denemeden sonra programın planladığı giriş iptal edilir.
- Yanlış koddan sonra şifreyi 2 dakika saklar ve pencere açılır açılmaz onunla girer. Bu da temizlenir.
- Boştayken `trac disconnect` bunları durdurmaz. Durduran tek şey, bağlanırken verilen iptaldir: `trac connectgui` ve hemen ardından `trac disconnect`.
- Son 90 saniyede başarısız bir giriş varsa (elle yapılan dahil) önceki SMS karışmasın diye beklenir.
- Şifreyi ilk çift tırnakta (`"`) kesip gönderir, böyle şifre gönderilmez.
- Sunucunun kimliği değişirse program şifreden önce sorar. Şifre gönderilmez, yeni parmak izi gösterilip onay istenir.

Sonuç pencereden değil, programın `helpdesk.log` dosyasından okunur.

### Müşteriye dokunmadan denemek

`node deneme/checkpoint-dene.js` gerçek Check Point programını sahte sunucuya bağlar, 127.0.0.1 bağlantısını kendisi ekleyip siler (VPN bağlıyken başlamaz, 15 dakika sürer). Sahte sunucuda bağlantı gerçekten kurulur.

FortiClient için: FortiClient'ta 127.0.0.1:10443 adresli **TEST** bağlantısı varken `node deneme/forti-dene.js`. Sahte sunucuyu kendisi açıp kapatır, sunucuya kaç giriş gittiğini sayar. Sahte sunucuda tünel kurulmaz, "bağlandı" satırı günlüğün bir kopyasına yazılarak denenir.

Mac'te: `node deneme/forti-dene-mac.js`. Aynı adresle bir de **Işık VPN ğş** adlı bağlantı ister, burada tünel de kurulur. `node deneme/checkpoint-dene-mac.js` ise program istemez, taklidini kullanır.

## Telefon

`projects` penceresi açılınca arka planda `claude remote-control` başlar; telefondaki Claude uygulamasından verilen iş bu bilgisayarda, `projects` klasöründe yapılır.

- Claude ilk seferde bir kez onay ister. Paneldeki **Telefonu bağla** düğmesi terminali açar, `y` yazılır.
- Telefonda ve VS Code'da aynı Claude hesabı açık olmalı. VS Code'da hesap değişirse bağlantı da yeni hesaba geçer.
- VS Code kapansa da sürer, bilgisayar kapanınca ya da uyuyunca kesilir. Bilgisayar yeniden açıldığında Windows oturumu açılınca kendiliğinden başlar, VS Code'u açmak gerekmez. Kilit ekranında henüz başlamaz.
- Oturum açılışındaki başlatmayı `giris.ps1` kurar (Başlangıç klasöründe **Projeler telefon** kısayolu). İstenmezse Görev Yöneticisi > Başlangıç uygulamaları'ndan kapatılır.
- Kapatmak için paneldeki **Telefon açık** düğmesi. Kapatılınca yeniden açılana kadar kapalı kalır, oturum açılışında da başlamaz.
- Durum ve günlük: `%LOCALAPPDATA%\Projeler`.

## Exe (VS Code olmadan)

`dist\Projeler.exe` aynı paneli VS Code olmadan açar. Tek dosyadır, içinde Node gömülüdür: başka bir şey kurmak gerekmez.

- Kayıtlar panelle aynı yerde: SAP sistemleri `~/.sap-mcp/systems.json`, VPN profilleri `~/.sap-mcp/vpn/vpn.json`, durum ve günlük `%LOCALAPPDATA%\Projeler`. Aynı bilgisayarda VS Code paneli, exe ve Claude (MCP) aynı bilgiyi görür.
- Çift tıklayınca bir an siyah pencere görünüp kapanır, panel Edge'in uygulama penceresinde açılır (Edge yoksa Chrome, o da yoksa varsayılan tarayıcı). Pencerenin tarayıcı profili ayrıdır, eşitleme ve eklentiler kapalıdır. Pencere kapanınca exe de kapanır. İkinci kez tıklamak yeni pencere açar, ikinci bir kopya başlatmaz. Başka bir sürüm çalışıyorsa kapanır, yerine yeni açılan geçer (VPN'e bağlanıyorsa kapanmaz).
- VPN ilerlemesi, kod ve onay soruları panelin içinde çıkar. Kurallar VS Code'dakiyle aynı (aynı sürücüler çalışır).
- Klasörler sekmesi `~/projects` altındaki `musteri`, `urun`, `kisisel` yapısını gösterir. Bu klasör yoksa Klasörler sekmesi hiç görünmez, exe SAP sistemleri sekmesiyle açılır. Başka yer için `SAP_PANEL_KOK` ortam değişkeni. Klasör VS Code kuruluysa onda, değilse Dosya Gezgini'nde açılır.
- Telefon bağlantısı exe'de yok (Claude'a bağlı, yalnızca VS Code panelinde).
- Exe imzasız: ilk açılışta Windows SmartScreen "Daha fazla bilgi → Yine de çalıştır" ister. Akıllı Uygulama Denetimi açıksa Windows engelleyebilir, o zaman panel kaynaktan açılır: `node exe/baslat.js`. Bir kez açılan exe sonradan da engellenebilir.
- Exe dosyaları ilk açılışta `%LOCALAPPDATA%\Projeler\uygulama\<sürüm>` altına açar, PowerShell sürücüleri oradan çalışır.

Derlemek: bir kez `cd exe && npm install`, sonra kök klasörde `node exe/derle.js` (`dist\Projeler.exe`, ~88 MB). Derleme exe'nin yapısını kendisi denetler (gömülü uygulama, PE başlığı, relocation tablosu). Simge postject'ten sonra değiştirilmeli; ters sırada exe açılmıyor.

Denemek (gerçek ayarlara ve VPN'e dokunmaz):

- `node exe/dene.js`: görünmez Edge'de panel, kayıt, kopyalama, şifreleme, sahte VPN ile kod / kilit / yeniden deneme akışı, tek kopya ve pencere kapanınca kapanma.
- `node deneme/pano-dene.js`: şifre kopyalamayı gerçek Windows panosuyla, ama ayrı bir oturum alanında dener. Kendi panonuz değişmez.
- `node exe/dene-sea.js`: exe'nin açılış akışı (`node:sea` taklidiyle dosyaların açılması ve oradan çalışması).
- `node exe/baslat.js`: exe'nin aynısı, kaynak klasörden.

## Dosyalar

| Dosya | İş |
|---|---|
| `cekirdek.js` | Ortak çekirdek: dosyalar, SAP GUI, VPN |
| `eklenti.js`, `panel/` | VS Code paneli |
| `mac.js` | Mac karşılıkları: Anahtar Zinciri, SAP GUI for Java, Finder, pano |
| `vpn-mac.js`, `forti.jxa` | Mac'te FortiClient penceresi, macOS izinleri ve iPhone'dan gelen kod |
| `checkpoint-mac.js`, `checkpoint.exp` | Mac'te Check Point'in komut satırı |
| `Projeler.command` | Mac'te çift tıklayınca paneli açar |
| `vpn.js` | Profilin programına göre doğru sürücüyü seçer |
| `forti.js`, `checkpoint.js` | Bağlanma: kurallar ve kararlar |
| `vpn-ortak.js` | İkisinin ortak parçaları: deneme kaydı, kilit, SMS ve e-posta kodu |
| `forti.ps1`, `checkpoint.ps1` | Programın penceresini okuyup kullanan sürücüler |
| `deneme/` | Sahte sunucular ve senaryolar, pakete girmez |
| `liste.js` | Sol ikon çubuğundaki liste |
| `telefon.js` | `claude remote-control`'ü arka planda açık tutan bekçi |
| `sap.js` | Aynı işlerin komut satırı hali, Claude bunu kullanır |
| `exe/uygulama.js` | Exe kipi: yerel sunucu, Edge uygulama penceresi, VS Code'un soru pencereleri yerine panel içi kutular |
| `exe/baslat.js` | Exe'nin giriş noktası: gömülü dosyaları açar, uygulamayı başlatır |
| `exe/derle.js` | `dist\Projeler.exe`'yi üretir ve denetler |
| `exe/dene.js`, `exe/dene-sea.js`, `exe/dene-mac.sh` | Exe kipinin denemeleri |
| `test.js` | `node --test test.js` |
| `kur.cmd` | Paketler ve VS Code'a kurar. Kod değişince yeniden çalıştır, sonra pencereleri yenile. |
| `masaustu.ps1` | Masaüstü simgesini koyar |
| `giris.ps1` | Telefon bağlantısını Windows oturum açılışına ekler |
| `simge.ps1` | Simge dosyalarını çizer |
