import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { getRequestMetadata } from '../common/request-metadata';
import { BranchesService } from './branches.service';
import {
  AssignEmployeeBranchDto,
  AssignUserBranchDto,
  CreateBranchDto,
  UpdateBranchDto,
} from './dto/branch.dto';

@Controller('branches')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  @Get()
  @Permissions('branch.view')
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.branches.list(user);
  }

  @Post()
  @Permissions('branch.manage')
  create(
    @Body() dto: CreateBranchDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.branches.create(dto, user, getRequestMetadata(request));
  }

  @Patch(':id')
  @Permissions('branch.manage')
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateBranchDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.branches.update(id, dto, user, getRequestMetadata(request));
  }

  @Post(':id/users')
  @Permissions('branch.assign')
  assignUser(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AssignUserBranchDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.branches.assignUser(id, dto, user, getRequestMetadata(request));
  }

  @Post(':id/employees')
  @Permissions('branch.assign')
  assignEmployee(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AssignEmployeeBranchDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.branches.assignEmployee(
      id,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Post(':id/switch')
  @Permissions('branch.view')
  switchBranch(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.branches.switchBranch(id, user, getRequestMetadata(request));
  }
}
