import { Body, Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { BadgesService } from './badges.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@ApiTags('Badges')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('badges')
export class BadgesController {
  constructor(private readonly badgesService: BadgesService) {}

  @Get()
  @ApiOperation({ summary: 'All active badges learners can earn' })
  listActiveBadges() {
    return this.badgesService.listActiveBadges();
  }

  @Get('me')
  @ApiOperation({ summary: "The logged-in learner's earned badges" })
  getMine(@Req() req: any) {
    return this.badgesService.getMyBadges(req.user.id);
  }
}
