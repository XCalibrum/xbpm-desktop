using System; using System.Windows; using System.Windows.Controls;
class P { [STAThread] static void Main(){ var b=new Button{Content="Usuń"}; var w=new Window{Title="Wpf",Width=300,Height=200,ShowActivated=false,Left=40,Top=40,Content=b};
b.Click+=(s,e)=>{ new Window{Title="Potwierdzenie",Width=200,Height=120,ShowActivated=false,Owner=w,Content=new Button{Content="Tak, usuń"}}.ShowDialog(); }; new Application().Run(w);} }
