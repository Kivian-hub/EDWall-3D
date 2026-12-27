"""Generate the isolated Alpha inputs in an empty staging folder.

The normal Desktop launcher and its migration support remain independent.
Apply the generated server file before bundling and insert the environment
guard in the server loader. Never target an existing installation.
"""
from pathlib import Path
import argparse

ROOT = Path(__file__).resolve().parents[1]

def between(s,left,right,new=''):
 a=s.index(left);b=s.index(right,a+len(left))
 return s[:a]+new+s[b:]
def replace(s,a,b):
 if a not in s:raise ValueError('Unexpected source revision')
 return s.replace(a,b)

def prepare_launcher(s):
 s=between(s,'                string legacy = PortalController.PreviousInstallDirectory','                if (File.Exists(languagePath))')
 s=s.replace('Tectum3DTrayLauncher','EDWall3DAlphaTray').replace('using Microsoft.Win32;','')
 s=between(s,'                try { PortalController.PrepareUpgrade','                using (EventWaitHandle stopEvt')
 s=between(s,'        private const string RunKeyPath','        public static bool IsSupportedNodeVersion',r'''        // Alpha never migrates or reuses data belonging to another installation.
        public static string AlphaRoot()
        {
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (Array.IndexOf(Environment.GetCommandLineArgs(), "--headless-test") >= 0)
                local = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "isolated-test");
            if (string.IsNullOrEmpty(local)) throw new IOException("Missing local profile.");
            return Path.Combine(local, "EDWall-3D-Alpha");
        }

        public static string ResolveDataDirectory(string portalDir)
        {
            return Path.Combine(AlphaRoot(), "data");
        }

        public static string ResolvePortalDirectory()
        {
            string dir = AppDomain.CurrentDomain.BaseDirectory;
            return File.Exists(Path.Combine(dir, "server", "server.mjs")) ? dir : null;
        }

        public static string ResolveNodeExecutable(string portalDir)
        {
            string node = Path.Combine(portalDir, "runtime", "node.exe");
            return File.Exists(node) ? node : null;
        }

''')
 s=between(s,'        public static bool IsAutostartEnabled','        public static bool ProbeHealth')
 s=between(s,'            string profileDir =','            string[] candidates =','            string profileDir = Path.Combine(AlphaRoot(), "Browser");\n')
 s=between(s,'                            // Chromium','                            UseShellExecute = false',r'''                            Arguments = string.Format("--app={0} --user-data-dir=\"{1}\" --window-size=1440,900", url, profileDir),
''')
 s=between(s,'            Button btnFw =','            Button btnRestart =').replace('btnBackup, btnFw, btnRestart','btnBackup, btnRestart')
 s=between(s,'            CheckBox chkAuto =','            Label lblLog').replace('_btnToggleLan, chkAuto,','_btnToggleLan,')
 s=between(s,'            ToolStripMenuItem autoItem =','            ToolStripMenuItem restartItem =').replace('backupItem, autoItem,','backupItem,')
 s=between(s,'            if (PortalController.ProbeHealth())\n            {','            string nodeVer;',r'''            if (PortalController.ProbeHealth())
                throw new InvalidOperationException(Ui.Label(
                    "Порт 8775 уже занят. Закройте другую редакцию через её меню или обратитесь в ИТ.",
                    "Port 8775 is in use. Quit the other edition from its menu or contact IT."));
''')
 s=s.replace('        private readonly string _lanConfigPath;','').replace('            _lanConfigPath = Path.Combine(_dataDir, "home-network.json");','')
 s=between(s,'        public string ReadConfigUrl','        private void StartupSequence()')
 s=between(s,'                UpdateSplash(Ui.Label("Определение Wi-Fi','                UpdateSplash(Ui.Label("Проверка локального сервера')
 s=between(s,'                string lan = ReadConfigUrl','                _trayIcon.ShowBalloonTip','                string tip = "127.0.0.1:8775";\n')
 s=s.replace('            SyncNetworkConfigFile();','')
 s=replace(s,'                _btnToggleLan.Enabled = false;',r'''                if (!_lanEnabled && MessageBox.Show(Ui.Label(
                    "Доступ из локальной сети потребует разрешения ИТ. Используйте только учебные данные. Не пересылайте QR-код. Включить доступ до перезапуска?",
                    "LAN access requires IT approval. Use sample data only. Keep the QR code private. Enable access for this session?"),
                    "EDWall-3D Alpha", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
                _btnToggleLan.Enabled = false;''')
 s=replace(s,'psi.EnvironmentVariables["TECTUM_DATA_DIR"] = _dataDir;','psi.EnvironmentVariables["EDWALL_ALPHA_DESKTOP_DATA"] = _dataDir;')
 s=replace(s,'            bool noBrowser =','            Environment.SetEnvironmentVariable("NODE_OPTIONS", null);\n            Environment.SetEnvironmentVariable("NODE_PATH", null);\n            bool noBrowser =')
 s=between(s,'                        Ui.Label("Не найден Node.js','                        "EDWall-3D",','                        Ui.Label("Нет встроенного Node.js. Обратитесь в ИТ.", "Bundled Node.js missing. Contact IT."),\n')
 s=between(s,'                    "Требуется Node.js 24.x (найдено:','            string serverEntry','                    "Проверьте комплект поставки через ИТ.", "Ask IT to verify the installed files."));\n            }\n')
 s=s.replace('FileName = "taskkill.exe"','FileName = Path.Combine(Environment.SystemDirectory, "taskkill.exe")')
 for v in ('runas','netsh.exe','Kladis3D','Tectum3D','--disable-extensions','--proxy-server','Registry.','migrate-data-dir','SetAutostart','SyncNetworkConfigFile'):assert v not in s,v

 return s


def prepare_server(s):
 s=replace(s,'const net = await loadNetworkConfig(networkConfigPath);','const net = {lanHost: undefined};')
 s=replace(s,'lanConfigPath: networkConfigPath,','lanConfigPath: undefined,')
 return between(s,'  if (!existsSync(defaultDb)) {','  const biDirEnv')


def main():
 parser=argparse.ArgumentParser(description=__doc__)
 parser.add_argument('destination',type=Path)
 args=parser.parse_args()
 destination=args.destination.resolve()
 if destination==ROOT or (destination.is_relative_to(ROOT) and not destination.is_relative_to(ROOT/'.local')):
  parser.error('Use an isolated build directory.')
 if not __debug__:
  parser.error('Source checks must be enabled.')
 files={}
 for part,transform in [('launcher/PortalLauncher.cs',prepare_launcher),('server/server.mjs',prepare_server)]:
  files[part]=transform((ROOT/part).read_text('utf-8-sig'))
 files['alpha-desktop.ini']='[Setup]\nAppId=EDWall3DAlpha\n'
 destination.mkdir(parents=True,exist_ok=False)
 for name,value in files.items():
  f=destination/name
  f.parent.mkdir(parents=True,exist_ok=True)
  f.write_bytes(value.encode('utf-8'))
 print('Prepared separate launcher, server and desktop marker')


if __name__=='__main__':
 main()
