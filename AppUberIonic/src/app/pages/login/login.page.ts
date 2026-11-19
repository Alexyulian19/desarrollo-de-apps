import { Component } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { IonicModule } from '@ionic/angular'
import { Router, RouterLink } from '@angular/router'
import { AuthService } from '../../services/auth.service'
import { getErrorMessage } from '../../core/errors'

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, IonicModule, RouterLink],
  templateUrl: './login.page.html',
})
export class LoginPage {
  login = ''
  password = ''
  error = ''
  loading = false

  constructor(private auth: AuthService, private router: Router) {}

  async onSubmit() {
    this.error = ''
    this.loading = true
    try {
      const user = await this.auth.login(this.login, this.password)
      this.router.navigate(['/' + user.role])
    } catch (e) {
      this.error = getErrorMessage(e)
    } finally {
      this.loading = false
    }
  }
}
