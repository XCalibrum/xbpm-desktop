// A small made-up program for the tests of Control. It never takes the focus from the person.
using System;
using System.Drawing;
using System.Windows.Forms;

class Faktury : Form
{
    readonly TextBox number = new TextBox { Location = new Point(140, 40), Width = 160 };
    readonly TextBox secret = new TextBox { Location = new Point(140, 70), Width = 160, UseSystemPasswordChar = true, Text = "sekret-123" };
    readonly ComboBox vat = new ComboBox { Location = new Point(140, 100), Width = 160, DropDownStyle = ComboBoxStyle.DropDownList };
    readonly CheckBox paid = new CheckBox { Location = new Point(140, 130), Text = "Opłacona" };
    readonly Label result = new Label { Location = new Point(20, 200), Width = 320, Text = "Brak faktur" };

    protected override bool ShowWithoutActivation { get { return true; } }

    Faktury()
    {
        Text = "Faktury testowe";
        StartPosition = FormStartPosition.Manual;
        Location = new Point(40, 40);
        Size = new Size(380, 340);
        vat.Items.AddRange(new object[] { "23%", "8%", "zwolniona" });
        vat.SelectedIndex = 0;
        var save = new Button { Location = new Point(140, 160), Text = "Zapisz" };
        save.Click += (s, e) => result.Text = number.Text == "" ? "Podaj numer" : "Zapisano " + number.Text + ", VAT " + vat.Text + (paid.Checked ? ", opłacona" : "");
        var remove = new Button { Location = new Point(230, 160), Text = "Usuń" };
        remove.Click += (s, e) => new Question("Usunąć fakturę?").ShowDialog(this);
        var off = new Button { Location = new Point(20, 160), Text = "Wyślij", Enabled = false };
        var menu = new MenuStrip();
        var file = new ToolStripMenuItem("Plik");
        file.DropDownItems.Add("Wyczyść", null, (s, e) => { number.Text = ""; result.Text = "Wyczyszczono"; });
        file.DropDownItems.Add("Archiwum", null, (s, e) => new Question("Archiwum faktur").ShowDialog(this));
        menu.Items.Add(file);
        var list = new ListBox { Location = new Point(20, 230), Size = new Size(320, 50) };
        list.Items.AddRange(new object[] { "FV/1/2026", "FV/2/2026" });
        list.DoubleClick += (s, e) => new Question("Podgląd " + list.Text).ShowDialog(this);
        // stays on UI Automation, so its dialog silences the program
        var gate = new CheckBox { Location = new Point(250, 130), Width = 100, Text = "Blokada" };
        gate.Click += (s, e) => new Question("Blokada").ShowDialog(this);
        Controls.AddRange(new Control[] {
            new Label { Location = new Point(20, 43), Text = "Numer faktury" }, number,
            new Label { Location = new Point(20, 73), Text = "Hasło" }, secret,
            new Label { Location = new Point(20, 103), Text = "Stawka VAT" }, vat, paid, save, remove, off, result, list, gate, menu });
        MainMenuStrip = menu;
    }

    class Question : Form
    {
        protected override bool ShowWithoutActivation { get { return true; } }
        public Question(string text)
        {
            Text = "Potwierdzenie";
            Size = new Size(260, 130);
            StartPosition = FormStartPosition.CenterParent;
            var yes = new Button { Text = "Tak, usuń", Location = new Point(20, 45), DialogResult = DialogResult.OK };
            Controls.Add(new Label { Text = text, Width = 200, Location = new Point(20, 15) });
            Controls.Add(yes);
        }
    }

    [STAThread]
    static void Main() { Application.EnableVisualStyles(); Application.Run(new Faktury()); }
}
