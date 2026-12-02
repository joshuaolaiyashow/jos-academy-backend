import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { DiscountService } from './discount.service';
import { ValidateDiscountDto } from './dto/validate-discount.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@ApiTags('Discounts')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('discounts')
export class DiscountController {
  constructor(private readonly discountService: DiscountService) {}

  @Post('validate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Check a discount code and preview the discounted price',
  })
  validate(@Req() req: any, @Body() dto: ValidateDiscountDto) {
    return this.discountService.validate(req.user.id, dto);
  }

  @Get('active')
  @ApiOperation({
    summary: 'Campaigns currently running that the student can use',
  })
  listActive(@Req() req: any) {
    return this.discountService.listActive(req.user.id);
  }

  @Get('my-redemptions')
  @ApiOperation({ summary: "The logged-in student's discount usage history" })
  myRedemptions(@Req() req: any) {
    return this.discountService.myRedemptions(req.user.id);
  }
}
